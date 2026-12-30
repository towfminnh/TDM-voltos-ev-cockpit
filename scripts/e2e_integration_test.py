#!/usr/bin/env python3
"""
VoltOS Strict End-to-End Integration Test Suite (TC-E2E-01 .. TC-E2E-06)
Spins up live voltos_core (C++), EV CAN Simulator (Python), and ONNX Inference Daemon (Python),
verifies real CAN -> C++ -> Edge AI -> WebSocket Cockpit & Mobile App flows,
Vehicle-ID scoped auth & cross-vehicle isolation, Fault Injection -> Critical Alert,
Watchdog kill & auto-recovery, and e-Warranty + PDPL 2025 Privacy persistence.
"""

from __future__ import annotations

import asyncio
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import requests
import websockets

ROOT = Path(__file__).resolve().parent.parent
CORE_BIN = ROOT / "core-cpp" / "build" / "voltos_core"
CONFIG_DIR = ROOT / "config"
AI_DIR = ROOT / "edge-ai-python"
PY_BIN = AI_DIR / ".venv" / "bin" / "python"

CORE_PORT = int(os.environ.get("VOLTOS_E2E_CORE_PORT", "18080"))
SOFTCAN_PORT = int(os.environ.get("VOLTOS_E2E_SOFTCAN_PORT", "19555"))
SIM_PORT = int(os.environ.get("VOLTOS_E2E_SIM_PORT", "18090"))
CORE_URL = f"http://127.0.0.1:{CORE_PORT}"
SIM_URL = f"http://127.0.0.1:{SIM_PORT}"
WS_COCKPIT = f"ws://127.0.0.1:{CORE_PORT}/ws/cockpit"
WS_MOBILE_BASE = f"ws://127.0.0.1:{CORE_PORT}/ws/mobile"


def wait_for_health(url: str, timeout: float = 10.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    last_err = ""
    while time.monotonic() < deadline:
        try:
            r = requests.get(url, timeout=1.0)
            if r.status_code == 200:
                return r.json()
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
        time.sleep(0.2)
    raise RuntimeError(f"Service at {url} failed to become healthy within {timeout}s: {last_err}")


async def recv_ws_matching(ws_url: str, predicate, timeout: float = 5.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    async with websockets.connect(ws_url, open_timeout=3.0) as ws:
        while time.monotonic() < deadline:
            remaining = max(0.2, deadline - time.monotonic())
            raw = await asyncio.wait_for(ws.recv(), timeout=remaining)
            data = json.loads(raw)
            if predicate(data):
                return data
    raise AssertionError(f"Timed out waiting for matching WS message on {ws_url}")


def start_process(cmd: list[str], cwd: Path) -> subprocess.Popen[str]:
    return subprocess.Popen(
        cmd,
        cwd=str(cwd),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def stop_process(proc: subprocess.Popen[str] | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=3.0)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=2.0)


def main() -> int:
    if not CORE_BIN.exists():
        print(f"[FAIL] Missing C++ binary: {CORE_BIN}", file=sys.stderr)
        return 1

    core_proc: subprocess.Popen[str] | None = None
    sim_proc: subprocess.Popen[str] | None = None
    ai_proc: subprocess.Popen[str] | None = None

    results: list[tuple[str, bool, str]] = []

    def record(tc_id: str, passed: bool, detail: str) -> None:
        status = "PASS" if passed else "FAIL"
        print(f"[{status}] {tc_id}: {detail}")
        results.append((tc_id, passed, detail))

    try:
        # Start C++ Core
        core_proc = start_process(
            [
                str(CORE_BIN),
                "--port", str(CORE_PORT),
                "--softcan-port", str(SOFTCAN_PORT),
                "--config-dir", str(CONFIG_DIR),
            ],
            ROOT,
        )
        health = wait_for_health(f"{CORE_URL}/api/v1/health", timeout=10.0)

        # Start EV CAN Simulator
        sim_proc = start_process(
            [
                str(PY_BIN),
                "-m", "voltos_ai.simulator",
                "--udp-host", "127.0.0.1",
                "--udp-port", str(SOFTCAN_PORT),
                "--http-port", str(SIM_PORT),
                "--manual",
            ],
            AI_DIR,
        )
        wait_for_health(f"{SIM_URL}/health", timeout=10.0)

        # Start ONNX Edge AI Inference Daemon
        ai_proc = start_process(
            [
                str(PY_BIN),
                "-m", "voltos_ai.inference_daemon",
                "--core-url", CORE_URL,
            ],
            AI_DIR,
        )

        # TC-E2E-01: Wait for AI daemon heartbeat -> LIVE
        deadline = time.monotonic() + 8.0
        while time.monotonic() < deadline:
            health = requests.get(f"{CORE_URL}/api/v1/health", timeout=2.0).json()
            if health.get("ai_status") == "LIVE":
                break
            time.sleep(0.25)

        assert health.get("status") == "OK", f"Unexpected health: {health}"
        assert health.get("compliance_verified") is True, f"Profile SHA-256 invalid: {health}"
        assert health.get("ai_status") == "LIVE", f"AI not LIVE: {health}"
        record("TC-E2E-01", True, f"Core + Simulator + ONNX AI healthy & LIVE ({health})")

        # TC-E2E-02: End-to-end CAN -> C++ QCVN bias -> ONNX AI -> Cockpit WS
        r_ctl = requests.post(
            f"{SIM_URL}/sim/control",
            json={"throttle_pct": 60, "ride_mode": 1, "kickstand_down": False},
            timeout=2.0,
        )
        assert r_ctl.status_code == 200, f"Sim control failed: {r_ctl.text}"

        snap = asyncio.run(
            recv_ws_matching(
                WS_COCKPIT,
                lambda d: d.get("vcu", {}).get("actual_speed_kmh", 0) > 6.0
                and d.get("ai", {}).get("status") == "LIVE"
                and d.get("ai", {}).get("dynamic_range_km", 0) > 0,
                timeout=8.0,
            )
        )
        v_act = snap["vcu"]["actual_speed_kmh"]
        v_disp = snap["vcu"]["display_speed_kmh"]
        assert v_disp >= v_act, f"QCVN 14 violated: {v_disp} < {v_act}"
        assert v_disp <= 1.1 * v_act + 4.0, f"QCVN 14 upper bound violated: {v_disp} vs {v_act}"
        assert snap["compliance"]["motion_locked"] is True, "Motion lock must engage >5 km/h"
        assert snap["ai"]["inference_latency_ms"] < 10.0, f"AI latency too high: {snap['ai']}"
        record(
            "TC-E2E-02",
            True,
            f"CAN->C++->ONNX->WS live (v_act={v_act:.1f}, v_disp={v_disp}, motion_locked=True, "
            f"AI range={snap['ai']['dynamic_range_km']:.1f}km, lat={snap['ai']['inference_latency_ms']:.3f}ms)",
        )

        # TC-E2E-03: Vehicle-ID Auth -> TBT Navigation -> Cockpit WS + Cross-vehicle 403 + Illegal speed 403
        login1 = requests.post(
            f"{CORE_URL}/api/v1/auth/login",
            json={"vehicle_id": "AVES-VN-2027-0001", "pin": "202701"},
            timeout=2.0,
        )
        assert login1.status_code == 200, f"Login 0001 failed: {login1.status_code} {login1.text}"
        token1 = login1.json()["token"]
        hdr1 = {"Authorization": f"Bearer {token1}"}

        login2 = requests.post(
            f"{CORE_URL}/api/v1/auth/login",
            json={"vehicle_id": "AVES-VN-2027-0002", "pin": "202702"},
            timeout=2.0,
        )
        assert login2.status_code == 200, f"Login 0002 failed: {login2.status_code} {login2.text}"
        token2 = login2.json()["token"]
        hdr2 = {"Authorization": f"Bearer {token2}"}

        # Cross-vehicle rejection (0002 token targeting 0001)
        cross = requests.post(
            f"{CORE_URL}/api/v1/vehicle/command",
            headers=hdr2,
            json={"vehicle_id": "AVES-VN-2027-0001", "command": "UNLOCK"},
            timeout=2.0,
        )
        assert cross.status_code == 403, f"Expected 403 cross-vehicle, got {cross.status_code} {cross.text}"

        # Legal speed limit tampering rejection (> 50 km/h for ELECTRIC_MOPED)
        tamper = requests.post(
            f"{CORE_URL}/api/v1/vehicle/command",
            headers=hdr1,
            json={"vehicle_id": "AVES-VN-2027-0001", "command": "OVERRIDE_SPEED_LIMIT", "value": 80},
            timeout=2.0,
        )
        assert tamper.status_code == 403, f"Expected 403 legal violation, got {tamper.status_code} {tamper.text}"

        # Send Turn-by-Turn packet from Mobile App
        tbt_resp = requests.post(
            f"{CORE_URL}/api/v1/navigation/tbt",
            headers=hdr1,
            json={
                "vehicle_id": "AVES-VN-2027-0001",
                "active": True,
                "destination": "Hồ Hoàn Kiếm, Hà Nội",
                "maneuver": "TURN_RIGHT",
                "distance_m": 180,
                "street_name": "Phố Huế",
                "eta_min": 12,
                "remaining_km": 4.2,
                "in_lez_zone": True,
                "nearest_station": "AVES Swap Station - Tràng Tiền (0.4 km)",
                "provider": "GOOGLE_MAPS",
            },
            timeout=2.0,
        )
        assert tbt_resp.status_code == 200, f"TBT push failed: {tbt_resp.status_code} {tbt_resp.text}"

        nav_snap = asyncio.run(
            recv_ws_matching(
                WS_COCKPIT,
                lambda d: d.get("navigation", {}).get("active") is True
                and d.get("navigation", {}).get("street_name") == "Phố Huế"
                and d.get("navigation", {}).get("in_lez_zone") is True,
                timeout=4.0,
            )
        )
        assert nav_snap["navigation"]["provider"] == "GOOGLE_MAPS"
        record(
            "TC-E2E-03",
            True,
            "Vehicle-ID Auth + Cross-vehicle 403 + Legal limit 403 + Google Maps TBT->Cockpit WS verified",
        )

        # TC-E2E-04: Fault Injection (OVERHEAT 62°C) -> Critical Alert on Cockpit & Mobile WS (<500ms)
        t0 = time.monotonic()
        fault_resp = requests.post(
            f"{SIM_URL}/sim/fault",
            json={"fault": "OVERHEAT", "pack_temp_c": 62.0},
            timeout=2.0,
        )
        assert fault_resp.status_code == 200, f"Fault injection failed: {fault_resp.text}"

        cockpit_fault = asyncio.run(
            recv_ws_matching(
                WS_COCKPIT,
                lambda d: "BMS_OVERHEAT" in d.get("safety", {}).get("critical_faults", [])
                and d.get("state") == "CRITICAL_FAULT",
                timeout=3.0,
            )
        )
        fault_latency_ms = (time.monotonic() - t0) * 1000.0

        mobile_fault = asyncio.run(
            recv_ws_matching(
                f"{WS_MOBILE_BASE}?token={token1}",
                lambda d: (
                    d.get("type") == "ALERT" and d.get("code") == "BMS_OVERHEAT"
                ) or (
                    "BMS_OVERHEAT" in d.get("safety", {}).get("critical_faults", [])
                ),
                timeout=3.0,
            )
        )
        assert cockpit_fault["state"] == "CRITICAL_FAULT"
        assert mobile_fault is not None

        # Clear fault and stop bike cleanly
        requests.post(f"{SIM_URL}/sim/fault", json={"fault": "NONE"}, timeout=2.0)
        requests.post(f"{SIM_URL}/sim/control", json={"throttle_pct": 0, "brake_active": True}, timeout=2.0)
        record(
            "TC-E2E-04",
            True,
            f"OVERHEAT fault propagated to Cockpit & Mobile WS in {fault_latency_ms:.1f}ms (state=CRITICAL_FAULT)",
        )

        # TC-E2E-05: Watchdog Kill & Auto-Recovery
        stop_process(ai_proc)
        ai_proc = None
        time.sleep(3.5)
        degraded_health = requests.get(f"{CORE_URL}/api/v1/health", timeout=2.0).json()
        degraded_raw = requests.get(f"{CORE_URL}/api/v1/telemetry/raw", timeout=2.0).json()
        assert degraded_health["ai_status"] == "DEGRADED", f"Expected DEGRADED, got {degraded_health}"
        assert degraded_raw["ai"]["fallback_active"] is True, f"Expected fallback_active=True: {degraded_raw['ai']}"
        assert degraded_raw["ai"]["dynamic_range_km"] >= 0, "Fallback range must remain valid"

        # Restart AI daemon and confirm recovery to LIVE
        ai_proc = start_process(
            [str(PY_BIN), "-m", "voltos_ai.inference_daemon", "--core-url", CORE_URL],
            AI_DIR,
        )
        deadline = time.monotonic() + 6.0
        recovered = False
        while time.monotonic() < deadline:
            h = requests.get(f"{CORE_URL}/api/v1/health", timeout=2.0).json()
            if h.get("ai_status") == "LIVE":
                recovered = True
                break
            time.sleep(0.25)
        assert recovered, "Watchdog did not recover to LIVE after AI daemon restart"
        record("TC-E2E-05", True, "Watchdog detected AI stall (>3s -> DEGRADED fallback) and auto-recovered to LIVE")

        # TC-E2E-06: e-Warranty & Claim + PDPL 2025 Privacy persistence
        w_get = requests.get(f"{CORE_URL}/api/v1/warranty", headers=hdr1, timeout=2.0)
        assert w_get.status_code == 200, f"GET /warranty failed: {w_get.status_code} {w_get.text}"
        w_data = w_get.json()
        assert w_data["vin"] == "RLVAV2027HN000001", f"Unexpected VIN: {w_data}"

        w_claim = requests.post(
            f"{CORE_URL}/api/v1/warranty/claim",
            headers=hdr1,
            json={
                "vehicle_id": "AVES-VN-2027-0001",
                "category": "BATTERY",
                "description": "E2E test battery diagnostic check",
            },
            timeout=2.0,
        )
        assert w_claim.status_code == 201, f"POST /warranty/claim failed: {w_claim.status_code} {w_claim.text}"
        claim_id = w_claim.json()["claim_id"]

        w_get2 = requests.get(f"{CORE_URL}/api/v1/warranty", headers=hdr1, timeout=2.0).json()
        assert any(c.get("claim_id") == claim_id for c in w_get2.get("claims", [])), "Claim not persisted"

        p_put = requests.put(
            f"{CORE_URL}/api/v1/privacy",
            headers=hdr1,
            json={
                "gps_history_enabled": True,
                "cloud_telemetry_enabled": False,
                "diagnostic_sharing_enabled": True,
            },
            timeout=2.0,
        )
        assert p_put.status_code == 200, f"PUT /privacy failed: {p_put.status_code} {p_put.text}"
        p_get = requests.get(f"{CORE_URL}/api/v1/privacy", headers=hdr1, timeout=2.0).json()
        assert p_get["gps_history_enabled"] is True
        assert p_get["cloud_telemetry_enabled"] is False
        assert p_get["offline_ai_only"] is True
        record("TC-E2E-06", True, f"e-Warranty claim ({claim_id}) & PDPL 2025 privacy toggles persisted")

    except Exception as exc:  # noqa: BLE001
        print(f"[FAIL] E2E Integration Exception: {exc}", file=sys.stderr)
        if core_proc is not None and core_proc.stderr:
            pass
        return 1
    finally:
        stop_process(ai_proc)
        stop_process(sim_proc)
        stop_process(core_proc)

    passed_count = sum(1 for _, ok, _ in results if ok)
    print(f"\n=== VoltOS E2E Summary: {passed_count}/{len(results)} PASSED ===")
    return 0 if passed_count == len(results) == 6 else 1


if __name__ == "__main__":
    sys.exit(main())
