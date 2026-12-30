"""Verification tests for Offline ONNX Edge AI Models & Inference Daemon (TC-AI-01 .. TC-AI-04)."""

from __future__ import annotations

import json
import threading
import time
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any, Dict, List

import numpy as np
import onnx
import onnxruntime as ort
from sklearn.metrics import f1_score, mean_absolute_error
from sklearn.model_selection import train_test_split

from voltos_ai.inference_daemon import InferenceDaemon
from voltos_ai.predictor import EdgeAIPredictor
from voltos_ai.train_models import (
    DEFAULT_MODELS_DIR,
    SEED,
    generate_bms_anomaly_dataset,
    generate_range_dataset,
)

MODELS_DIR = DEFAULT_MODELS_DIR
RANGE_MODEL_PATH = MODELS_DIR / "range_estimator.onnx"
BMS_MODEL_PATH = MODELS_DIR / "bms_anomaly.onnx"
BENCHMARK_REPORT_PATH = MODELS_DIR / "benchmark_report.json"


def test_tc_ai_01_onnx_models_exist_valid_and_under_5mb() -> None:
    """TC-AI-01: Both ONNX models exist, validate cleanly, load in onnxruntime, combined < 5MB."""
    assert RANGE_MODEL_PATH.exists(), f"Missing {RANGE_MODEL_PATH}"
    assert BMS_MODEL_PATH.exists(), f"Missing {BMS_MODEL_PATH}"

    onnx.checker.check_model(onnx.load(str(RANGE_MODEL_PATH)))
    onnx.checker.check_model(onnx.load(str(BMS_MODEL_PATH)))

    r_sess = ort.InferenceSession(str(RANGE_MODEL_PATH), providers=["CPUExecutionProvider"])
    b_sess = ort.InferenceSession(str(BMS_MODEL_PATH), providers=["CPUExecutionProvider"])
    assert len(r_sess.get_inputs()) == 1
    assert len(b_sess.get_inputs()) == 1

    total_bytes = RANGE_MODEL_PATH.stat().st_size + BMS_MODEL_PATH.stat().st_size
    assert total_bytes < 5 * 1024 * 1024, f"Combined size {total_bytes} exceeds 5 MB"


def test_tc_ai_02_range_estimator_accuracy_and_monotonicity() -> None:
    """TC-AI-02: Held-out MAE < 5.0 km, SOC monotonicity, and SPORT < ECO dynamic range."""
    # Verify held-out test MAE directly via ONNX Runtime
    X_r, y_r = generate_range_dataset(n_samples=15000, seed=SEED)
    _, X_test, _, y_test = train_test_split(X_r, y_r, test_size=0.20, random_state=SEED)

    r_sess = ort.InferenceSession(str(RANGE_MODEL_PATH), providers=["CPUExecutionProvider"])
    y_pred = np.maximum(0.0, r_sess.run(None, {r_sess.get_inputs()[0].name: X_test})[0].reshape(-1))
    mae_km = float(mean_absolute_error(y_test, y_pred))
    assert mae_km < 5.0, f"Range MAE {mae_km:.3f} km >= 5.0 km"

    predictor = EdgeAIPredictor(models_dir=MODELS_DIR)

    # Physical monotonicity: higher SOC -> strictly longer dynamic range
    soc_ranges = []
    for soc in (20.0, 45.0, 70.0, 95.0):
        res = predictor.predict(
            soc_pct=soc,
            soh_pct=97.0,
            ride_mode="NORMAL",
            speed_kmh=30.0,
            throttle_pct=45.0,
            power_w=1400.0,
            pack_voltage_v=48.0 + 0.175 * soc,
            pack_current_a=24.0,
            pack_temp_c=34.0,
            cell_delta_mv=25.0,
        )
        soc_ranges.append(res.dynamic_range_km)
    assert soc_ranges[0] < soc_ranges[1] < soc_ranges[2] < soc_ranges[3], f"Non-monotonic SOC ranges: {soc_ranges}"

    # Drive mode impact: ECO gentle > NORMAL > SPORT aggressive at identical SOC
    eco_res = predictor.predict(
        soc_pct=80.0,
        soh_pct=97.0,
        ride_mode="ECO",
        speed_kmh=26.0,
        throttle_pct=30.0,
        power_w=850.0,
        pack_voltage_v=61.5,
        pack_current_a=14.0,
        pack_temp_c=33.0,
        cell_delta_mv=22.0,
    )
    sport_res = predictor.predict(
        soc_pct=80.0,
        soh_pct=97.0,
        ride_mode="SPORT",
        speed_kmh=48.0,
        throttle_pct=95.0,
        power_w=3800.0,
        pack_voltage_v=59.2,
        pack_current_a=64.0,
        pack_temp_c=40.0,
        cell_delta_mv=35.0,
    )
    assert sport_res.dynamic_range_km < eco_res.dynamic_range_km, (
        f"Expected SPORT ({sport_res.dynamic_range_km} km) < ECO ({eco_res.dynamic_range_km} km)"
    )

    # Zero SOC predicts 0 km
    zero_res = predictor.predict(
        soc_pct=0.0,
        soh_pct=97.0,
        ride_mode="NORMAL",
        speed_kmh=0.0,
        throttle_pct=0.0,
        power_w=0.0,
        pack_voltage_v=48.0,
        pack_current_a=0.0,
        pack_temp_c=32.0,
        cell_delta_mv=20.0,
    )
    assert zero_res.dynamic_range_km == 0.0


def test_tc_ai_03_bms_anomaly_sensitivity_specificity_and_f1() -> None:
    """TC-AI-03: Normal < 0.35 (NORMAL), injected faults >= 0.70 (ANOMALY), held-out F1 >= 0.90."""
    # Held-out F1 score directly via ONNX Runtime
    X_b, y_b = generate_bms_anomaly_dataset(n_samples=15000, seed=SEED + 1)
    _, X_test, _, y_test = train_test_split(X_b, y_b, test_size=0.20, random_state=SEED, stratify=y_b)

    b_sess = ort.InferenceSession(str(BMS_MODEL_PATH), providers=["CPUExecutionProvider"])
    probs = b_sess.run(None, {b_sess.get_inputs()[0].name: X_test})[1][:, 1]
    preds = (probs >= 0.5).astype(np.int64)
    f1 = float(f1_score(y_test, preds))
    assert f1 >= 0.90, f"BMS Anomaly F1 {f1:.4f} < 0.90"

    predictor = EdgeAIPredictor(models_dir=MODELS_DIR)

    # Normal telemetry
    normal = predictor.predict(
        soc_pct=78.4,
        soh_pct=97.2,
        ride_mode="NORMAL",
        speed_kmh=34.0,
        throttle_pct=50.0,
        power_w=1800.0,
        pack_voltage_v=60.4,
        pack_current_a=29.8,
        pack_temp_c=35.5,
        cell_delta_mv=28.0,
        motor_temp_c=42.0,
    )
    assert normal.anomaly_score < 0.35
    assert normal.bms_ai_status == "NORMAL"

    # Injected OVERHEAT (62C)
    overheat = predictor.predict(
        soc_pct=75.0,
        soh_pct=96.0,
        ride_mode="NORMAL",
        speed_kmh=30.0,
        throttle_pct=45.0,
        power_w=1600.0,
        pack_voltage_v=59.8,
        pack_current_a=27.0,
        pack_temp_c=62.0,
        cell_delta_mv=45.0,
        motor_temp_c=72.0,
    )
    assert overheat.anomaly_score >= 0.70
    assert overheat.bms_ai_status == "ANOMALY"

    # Injected CELL_IMBALANCE (360 mV)
    imbalance = predictor.predict(
        soc_pct=68.0,
        soh_pct=92.0,
        ride_mode="NORMAL",
        speed_kmh=28.0,
        throttle_pct=40.0,
        power_w=1400.0,
        pack_voltage_v=58.6,
        pack_current_a=24.0,
        pack_temp_c=37.0,
        cell_delta_mv=360.0,
        motor_temp_c=45.0,
    )
    assert imbalance.anomaly_score >= 0.70
    assert imbalance.bms_ai_status == "ANOMALY"

    # Injected OVERCURRENT (135 A)
    overcurrent = predictor.predict(
        soc_pct=72.0,
        soh_pct=95.0,
        ride_mode="SPORT",
        speed_kmh=42.0,
        throttle_pct=100.0,
        power_w=3900.0,
        pack_voltage_v=53.5,
        pack_current_a=135.0,
        pack_temp_c=46.0,
        cell_delta_mv=95.0,
        motor_temp_c=78.0,
    )
    assert overcurrent.anomaly_score >= 0.70
    assert overcurrent.bms_ai_status == "ANOMALY"


def test_tc_ai_04_cpu_latency_and_benchmark_report() -> None:
    """TC-AI-04: CPU p95 inference latency < 10.0 ms over 250+ runs & valid benchmark_report.json."""
    assert BENCHMARK_REPORT_PATH.exists(), f"Missing {BENCHMARK_REPORT_PATH}"
    report = json.loads(BENCHMARK_REPORT_PATH.read_text(encoding="utf-8"))
    assert report["all_targets_passed"] is True
    assert report["combined_size_mb"] < 5.0
    assert report["models"]["range_estimator"]["metrics"]["mae_km"] < 5.0
    assert report["models"]["bms_anomaly"]["metrics"]["f1_score"] >= 0.90
    assert report["latency_cpu_combined"]["p95_ms"] < 10.0
    assert report["latency_cpu_combined"]["runs"] >= 200

    # Live measurement through EdgeAIPredictor wrapper (250 runs)
    predictor = EdgeAIPredictor(models_dir=MODELS_DIR)
    sample_kwargs: Dict[str, Any] = {
        "soc_pct": 78.4,
        "soh_pct": 97.2,
        "ride_mode": "NORMAL",
        "speed_kmh": 34.0,
        "throttle_pct": 52.0,
        "power_w": 1850.0,
        "pack_voltage_v": 61.8,
        "pack_current_a": 29.9,
        "pack_temp_c": 36.5,
        "cell_delta_mv": 28.0,
        "cycle_count": 42.0,
        "motor_temp_c": 41.2,
    }
    # Warmup
    for _ in range(15):
        predictor.predict(**sample_kwargs)

    latencies = []
    for _ in range(250):
        t0 = time.perf_counter()
        predictor.predict(**sample_kwargs)
        latencies.append((time.perf_counter() - t0) * 1000.0)

    p95_ms = float(np.percentile(latencies, 95))
    assert p95_ms < 10.0, f"Live wrapper p95 latency {p95_ms:.3f} ms >= 10.0 ms"


def test_inference_daemon_polls_and_posts_heartbeat() -> None:
    """Verify InferenceDaemon polls /api/v1/telemetry/raw and posts to /api/v1/internal/ai-update."""
    received_updates: List[Dict[str, Any]] = []
    telemetry_state: Dict[str, Any] = {
        "vcu": {
            "actual_speed_kmh": 34.0,
            "power_w": 1850,
            "ride_mode": "NORMAL",
            "throttle_pct": 52,
            "motor_temp_c": 41.2,
        },
        "bms": {
            "soc_pct": 78.4,
            "soh_pct": 97.2,
            "pack_voltage_v": 61.8,
            "pack_current_a": 29.9,
            "pack_temp_c": 36.5,
            "cell_delta_mv": 28,
            "cycle_count": 42,
        },
    }

    class MockCoreHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/api/v1/telemetry/raw":
                body = json.dumps(telemetry_state).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(HTTPStatus.NOT_FOUND)
                self.end_headers()

        def do_POST(self) -> None:  # noqa: N802
            if self.path == "/api/v1/internal/ai-update":
                length = int(self.headers.get("Content-Length", "0"))
                payload = json.loads(self.rfile.read(length).decode("utf-8"))
                received_updates.append(payload)
                body = b'{"status":"OK"}'
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            else:
                self.send_response(HTTPStatus.NOT_FOUND)
                self.end_headers()

    server = HTTPServer(("127.0.0.1", 0), MockCoreHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
    thread.start()

    daemon = InferenceDaemon(
        core_url=f"http://127.0.0.1:{port}",
        interval_ms=500,
        models_dir=MODELS_DIR,
    )
    try:
        # Step 1: Normal telemetry
        res_normal = daemon.step_once()
        assert res_normal is not None
        assert res_normal.bms_ai_status == "NORMAL"
        assert res_normal.dynamic_range_km > 40.0

        # Step 2: Overheat telemetry
        telemetry_state["bms"]["pack_temp_c"] = 64.0
        res_fault = daemon.step_once()
        assert res_fault is not None
        assert res_fault.bms_ai_status == "ANOMALY"
        assert res_fault.anomaly_score >= 0.70

        assert daemon.success_count == 2
        assert daemon.error_count == 0
        assert len(received_updates) == 2

        required_keys = {
            "dynamic_range_km",
            "linear_range_km",
            "wh_per_km",
            "anomaly_score",
            "bms_ai_status",
            "inference_latency_ms",
            "model_version",
            "timestamp_ms",
        }
        for update in received_updates:
            assert required_keys.issubset(update.keys())
    finally:
        daemon.close()
        server.shutdown()
        server.server_close()
        thread.join(timeout=2.0)
