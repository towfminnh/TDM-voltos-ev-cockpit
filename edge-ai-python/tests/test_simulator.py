"""Unit and HTTP integration tests for VoltOS EV Physics Simulator & Fault Injector (TC-AI-05)."""

from __future__ import annotations

import socket
import time

import requests

from voltos_ai.can_codec import (
    BMS_FAULT_CELL_IMBALANCE,
    BMS_FAULT_OVERCURRENT,
    BMS_FAULT_OVERHEAT,
    BmsHealthFrame,
    BmsPackFrame,
    RideMode,
    SecurityImuFrame,
    VcuMotorFrame,
    decode_can_frame,
)
from voltos_ai.simulator import EvPhysicsSimulator, SimulatorRunner, VehicleSimState


def test_tc_ai_05_physics_acceleration_soc_drain_and_mode_limits() -> None:
    """TC-AI-05: Throttle increases speed, drains SOC, respects ECO/NORMAL/SPORT ceilings."""
    results = {}
    for mode in (RideMode.ECO, RideMode.NORMAL, RideMode.SPORT):
        sim = EvPhysicsSimulator(
            initial_state=VehicleSimState(soc_pct=85.0, ride_mode=mode, throttle_pct=100),
            auto_drive=False,
        )
        initial_soc = sim.get_state().soc_pct
        for _ in range(400):  # 20 seconds at 20 Hz
            sim.step(0.05)
        st = sim.get_state()
        assert st.speed_kmh > 25.0
        assert st.soc_pct < initial_soc
        assert st.odometer_km > 1248.6
        assert st.motor_temp_c > 34.0
        results[mode] = st

    # Mode top-speed & legal class ceiling checks (Luat TTATGTDB 2024 <= 50 km/h, <= 4000 W)
    assert results[RideMode.ECO].speed_kmh < results[RideMode.NORMAL].speed_kmh
    assert results[RideMode.NORMAL].speed_kmh < results[RideMode.SPORT].speed_kmh
    assert results[RideMode.SPORT].speed_kmh <= 50.1
    assert results[RideMode.SPORT].power_w <= 4000.1


def test_tc_ai_05_regenerative_braking_and_kickstand_interlock() -> None:
    """TC-AI-05: Braking at speed generates negative regen power; kickstand blocks drive."""
    sim = EvPhysicsSimulator(
        initial_state=VehicleSimState(speed_kmh=35.0, soc_pct=70.0, brake_active=True),
        auto_drive=False,
    )
    initial_soc = sim.get_state().soc_pct
    st_after_one = sim.step(0.05)
    assert st_after_one.power_w < 0.0
    assert st_after_one.pack_current_a < 0.0
    assert st_after_one.speed_kmh < 35.0

    for _ in range(20):
        sim.step(0.05)
    assert sim.get_state().soc_pct > initial_soc

    # Kickstand interlock prevents propulsion
    sim_kick = EvPhysicsSimulator(
        initial_state=VehicleSimState(speed_kmh=0.0, throttle_pct=90, kickstand_down=True),
        auto_drive=False,
    )
    for _ in range(40):
        sim_kick.step(0.05)
    st_kick = sim_kick.get_state()
    assert st_kick.ready is False
    assert st_kick.speed_kmh == 0.0
    assert st_kick.power_w == 0.0


def test_tc_ai_05_fault_injector_transitions_and_clean_reset() -> None:
    """TC-AI-05: Fault Injector toggles OVERHEAT, CELL_IMBALANCE, OVERCURRENT, THEFT_VIBRATION, NONE."""
    sim = EvPhysicsSimulator(auto_drive=False)

    # OVERHEAT
    st = sim.apply_fault({"fault": "OVERHEAT", "pack_temp_c": 63.5})
    assert st["active_fault"] == "OVERHEAT"
    assert st["pack_temp_c"] >= 63.0
    assert st["bms_hw_fault_mask"] & BMS_FAULT_OVERHEAT

    # CELL_IMBALANCE
    st = sim.apply_fault({"fault": "CELL_IMBALANCE", "cell_delta_mv": 380})
    assert st["active_fault"] == "CELL_IMBALANCE"
    assert st["cell_delta_mv"] == 380
    assert st["bms_hw_fault_mask"] & BMS_FAULT_CELL_IMBALANCE

    # OVERCURRENT
    st = sim.apply_fault({"fault": "OVERCURRENT", "pack_current_a": 140.0})
    assert st["active_fault"] == "OVERCURRENT"
    assert st["pack_current_a"] == 140.0
    assert st["bms_hw_fault_mask"] & BMS_FAULT_OVERCURRENT

    # THEFT_VIBRATION
    st = sim.apply_fault({"fault": "THEFT_VIBRATION", "imu_vibration_level": 88})
    assert st["active_fault"] == "THEFT_VIBRATION"
    assert st["imu_vibration_level"] == 88

    # NONE (clean reset)
    st = sim.apply_fault({"fault": "NONE"})
    sim.step(0.05)
    after_reset = sim.get_state()
    assert after_reset.active_fault == "NONE"
    assert after_reset.pack_temp_c < 45.0
    assert after_reset.cell_delta_mv < 100
    assert after_reset.imu_vibration_level < 20
    assert after_reset.bms_hw_fault_mask == 0


def test_simulator_http_server_and_udp_can_stream() -> None:
    """End-to-end test of SimulatorRunner HTTP control/fault API and SoftCAN UDP frames."""
    rx_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx_sock.bind(("127.0.0.1", 0))
    rx_sock.settimeout(2.0)
    _, udp_port = rx_sock.getsockname()

    runner = SimulatorRunner(
        udp_host="127.0.0.1",
        udp_port=udp_port,
        can_interface=None,
        http_host="127.0.0.1",
        http_port=0,
        hz=20.0,
        auto_drive=False,
    )
    runner.start()
    base_url = f"http://127.0.0.1:{runner.http_port}"

    try:
        # Health & state check
        r_health = requests.get(f"{base_url}/health", timeout=2.0)
        assert r_health.status_code == 200
        assert r_health.json()["status"] == "OK"

        # Control endpoint: set SPORT + throttle 80% + ambient lux 20 (Auto Night)
        r_ctrl = requests.post(
            f"{base_url}/sim/control",
            json={"ride_mode": "SPORT", "throttle_pct": 80, "ambient_lux_pct": 20},
            timeout=2.0,
        )
        assert r_ctrl.status_code == 200
        assert r_ctrl.json()["state"]["ride_mode"] == "SPORT"

        # Fault endpoint: inject OVERHEAT 62C
        r_fault = requests.post(
            f"{base_url}/sim/fault",
            json={"fault": "OVERHEAT", "pack_temp_c": 62.0},
            timeout=2.0,
        )
        assert r_fault.status_code == 200
        assert r_fault.json()["state"]["pack_temp_c"] == 62.0

        # Invalid fault returns 400
        r_bad = requests.post(
            f"{base_url}/sim/fault",
            json={"fault": "UNKNOWN_FAULT"},
            timeout=2.0,
        )
        assert r_bad.status_code == 400

        # Collect incoming UDP CAN frames and verify decoded overheat + VCU + health + IMU
        seen_types = set()
        saw_overheat_pack = False
        saw_overheat_health = False
        deadline = time.monotonic() + 2.0
        while time.monotonic() < deadline and not (saw_overheat_pack and saw_overheat_health and len(seen_types) >= 4):
            raw, _ = rx_sock.recvfrom(64)
            decoded = decode_can_frame(raw)
            assert decoded is not None
            seen_types.add(type(decoded))
            if isinstance(decoded, BmsPackFrame) and decoded.pack_temp_c >= 61.5:
                saw_overheat_pack = True
            if isinstance(decoded, BmsHealthFrame) and (decoded.bms_hw_fault_mask & BMS_FAULT_OVERHEAT):
                saw_overheat_health = True

        assert saw_overheat_pack
        assert saw_overheat_health
        assert VcuMotorFrame in seen_types
        assert SecurityImuFrame in seen_types
    finally:
        runner.stop()
        rx_sock.close()
