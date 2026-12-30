"""Deterministic training, ONNX export, and CPU latency benchmarking for VoltOS Edge AI.

Generates >= 10,000 synthetic Vietnam urban EV telemetry samples (seed=42),
trains two lightweight models:
  1. Smart Dynamic Range Estimator -> models/range_estimator.onnx
  2. BMS Anomaly Detector          -> models/bms_anomaly.onnx

Exports both using standard ONNX operators verified with `onnx.checker` and
`onnxruntime.InferenceSession` (CPUExecutionProvider), and writes real
accuracy, size, and latency benchmarks to models/benchmark_report.json.
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Tuple

import numpy as np
import onnx
import onnxruntime as ort
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.metrics import (
    accuracy_score,
    f1_score,
    mean_absolute_error,
    precision_score,
    r2_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPClassifier, MLPRegressor
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger(__name__)

SEED = 42
MODEL_VERSION = "voltos-onnx-v1.0.0"
ONNX_OPSET = 17

RANGE_FEATURE_NAMES = [
    "soc_pct",
    "soh_pct",
    "ride_mode",
    "speed_kmh",
    "throttle_pct",
    "power_w",
    "pack_temp_c",
    "cycle_count",
]

BMS_ANOMALY_FEATURE_NAMES = [
    "soc_pct",
    "pack_voltage_v",
    "pack_current_a",
    "pack_temp_c",
    "cell_delta_mv",
    "soh_pct",
    "motor_temp_c",
]

DEFAULT_MODELS_DIR = Path(__file__).resolve().parent.parent / "models"


def generate_range_dataset(
    n_samples: int = 15000, seed: int = SEED
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate synthetic Vietnam urban EV range estimation dataset."""
    rng = np.random.default_rng(seed)

    soc_pct = rng.uniform(0.0, 100.0, size=n_samples)
    soh_pct = rng.uniform(78.0, 100.0, size=n_samples)
    ride_mode = rng.integers(0, 3, size=n_samples).astype(np.float64)

    # Urban Vietnam speed profile (Hanoi / HCMC stop-and-go + boulevard cruise)
    mode_max_speed = np.where(ride_mode == 0, 32.0, np.where(ride_mode == 1, 45.0, 52.0))
    speed_kmh = rng.uniform(0.0, 1.0, size=n_samples) * mode_max_speed

    throttle_pct = np.clip(
        (speed_kmh / np.maximum(mode_max_speed, 1.0)) * 80.0
        + rng.normal(5.0, 16.0, size=n_samples),
        0.0,
        100.0,
    )

    mode_max_power = np.where(ride_mode == 0, 1800.0, np.where(ride_mode == 1, 3000.0, 4000.0))
    # Include ~15% regenerative braking samples (negative power)
    is_regen = rng.random(size=n_samples) < 0.15
    pos_power = (throttle_pct / 100.0) * mode_max_power * rng.uniform(0.65, 1.05, size=n_samples)
    regen_power = -rng.uniform(100.0, 850.0, size=n_samples)
    power_w = np.where(is_regen & (speed_kmh > 3.0), regen_power, pos_power)

    # Vietnam climate: Hanoi winter 15C to summer peak 42C + battery heating
    ambient_c = rng.uniform(15.0, 42.0, size=n_samples)
    pack_temp_c = np.clip(
        ambient_c + 0.0028 * np.abs(power_w) + rng.normal(0.0, 2.0, size=n_samples),
        12.0,
        65.0,
    )
    cycle_count = rng.uniform(0.0, 1000.0, size=n_samples)

    # Physical usable energy & dynamic consumption (Wh/km)
    temp_penalty = (
        1.0
        - 0.004 * np.maximum(0.0, 22.0 - pack_temp_c)
        - 0.005 * np.maximum(0.0, pack_temp_c - 42.0)
    )
    usable_wh = 2400.0 * (soc_pct / 100.0) * (soh_pct / 100.0) * np.clip(temp_penalty, 0.72, 1.0)

    mode_wh_penalty = np.where(ride_mode == 0, 0.0, np.where(ride_mode == 1, 4.5, 11.5))
    wh_per_km = (
        19.5
        + mode_wh_penalty
        + 0.075 * throttle_pct
        + 0.0048 * (speed_kmh ** 2)
        + 0.0018 * np.maximum(power_w, 0.0)
        - 0.0012 * np.maximum(-power_w, 0.0)
        + 0.0018 * cycle_count
    )
    wh_per_km = np.clip(wh_per_km, 15.0, 85.0)

    # Realistic slight traffic noise
    noise_km = rng.normal(0.0, 0.9, size=n_samples)
    dynamic_range_km = np.where(soc_pct <= 0.5, 0.0, np.maximum(0.0, usable_wh / wh_per_km + noise_km))

    X = np.column_stack(
        [
            soc_pct,
            soh_pct,
            ride_mode,
            speed_kmh,
            throttle_pct,
            power_w,
            pack_temp_c,
            cycle_count,
        ]
    ).astype(np.float32)
    y = dynamic_range_km.astype(np.float32)
    return X, y


def generate_bms_anomaly_dataset(
    n_samples: int = 15000, seed: int = SEED + 1
) -> Tuple[np.ndarray, np.ndarray]:
    """Generate synthetic BMS telemetry dataset covering normal + QCVN 31:2026 fault modes."""
    rng = np.random.default_rng(seed)

    n_normal = int(n_samples * 0.65)
    n_anom = n_samples - n_normal

    # --- Normal urban EV operation (label 0) ---
    n_soc = rng.uniform(5.0, 100.0, size=n_normal)
    n_soh = rng.uniform(82.0, 100.0, size=n_normal)
    n_curr = np.clip(rng.normal(24.0, 22.0, size=n_normal), -20.0, 88.0)
    n_ocv = 48.0 + 0.175 * n_soc
    n_volt = np.clip(
        n_ocv - 0.045 * n_curr + rng.normal(0.0, 0.6, size=n_normal),
        44.0,
        66.0,
    )
    n_temp = np.clip(
        rng.uniform(20.0, 38.0, size=n_normal)
        + 0.0022 * (n_curr ** 2)
        + rng.normal(0.0, 1.8, size=n_normal),
        16.0,
        48.0,
    )
    n_delta = np.clip(
        18.0 + 0.22 * np.abs(n_curr) + (100.0 - n_soh) * 1.8 + rng.exponential(10.0, size=n_normal),
        5.0,
        135.0,
    )
    n_motor_temp = np.clip(
        n_temp + 0.35 * np.abs(n_curr) + rng.normal(2.0, 3.0, size=n_normal),
        18.0,
        85.0,
    )

    X_normal = np.column_stack(
        [n_soc, n_volt, n_curr, n_temp, n_delta, n_soh, n_motor_temp]
    )
    y_normal = np.zeros(n_normal, dtype=np.int64)

    # --- Anomalous / Faulty BMS telemetry (label 1) ---
    # Split evenly across 5 realistic failure categories
    counts = [n_anom // 5] * 5
    counts[0] += n_anom - sum(counts)

    anom_blocks = []

    # 1. Thermal Overheat (>= 53C, including QCVN >= 55C)
    c = counts[0]
    soc = rng.uniform(5.0, 100.0, size=c)
    soh = rng.uniform(72.0, 100.0, size=c)
    curr = np.clip(rng.normal(35.0, 28.0, size=c), -15.0, 115.0)
    volt = np.clip(48.0 + 0.175 * soc - 0.05 * curr + rng.normal(0.0, 0.9, size=c), 42.5, 66.5)
    temp = rng.uniform(53.5, 82.0, size=c)
    delta = np.clip(rng.uniform(25.0, 220.0, size=c), 15.0, 350.0)
    mtemp = np.clip(temp + rng.uniform(0.0, 22.0, size=c), 45.0, 110.0)
    anom_blocks.append(np.column_stack([soc, volt, curr, temp, delta, soh, mtemp]))

    # 2. Cell Imbalance (>= 240 mV, including QCVN >= 300 mV)
    c = counts[1]
    soc = rng.uniform(5.0, 100.0, size=c)
    soh = rng.uniform(68.0, 98.0, size=c)
    curr = np.clip(rng.normal(25.0, 20.0, size=c), -15.0, 90.0)
    volt = np.clip(48.0 + 0.175 * soc - 0.055 * curr + rng.normal(0.0, 1.2, size=c), 42.5, 66.5)
    temp = rng.uniform(24.0, 50.0, size=c)
    delta = rng.uniform(240.0, 540.0, size=c)
    mtemp = np.clip(temp + 0.3 * np.abs(curr) + rng.normal(2.0, 3.0, size=c), 22.0, 88.0)
    anom_blocks.append(np.column_stack([soc, volt, curr, temp, delta, soh, mtemp]))

    # 3. Overcurrent (> 110 A, including QCVN > 120 A)
    c = counts[2]
    soc = rng.uniform(10.0, 100.0, size=c)
    soh = rng.uniform(75.0, 100.0, size=c)
    curr = rng.uniform(110.0, 185.0, size=c)
    volt = np.clip(48.0 + 0.175 * soc - 0.065 * curr + rng.normal(0.0, 1.0, size=c), 39.0, 65.0)
    temp = rng.uniform(34.0, 66.0, size=c)
    delta = rng.uniform(40.0, 260.0, size=c)
    mtemp = np.clip(temp + rng.uniform(15.0, 38.0, size=c), 45.0, 115.0)
    anom_blocks.append(np.column_stack([soc, volt, curr, temp, delta, soh, mtemp]))

    # 4. Undervoltage (< 42.0 V) or Overvoltage (> 67.2 V)
    c = counts[3]
    is_under = rng.random(size=c) < 0.6
    soc = np.where(is_under, rng.uniform(0.0, 25.0, size=c), rng.uniform(85.0, 100.0, size=c))
    soh = rng.uniform(70.0, 99.0, size=c)
    curr = np.where(is_under, rng.uniform(10.0, 95.0, size=c), rng.uniform(-25.0, 5.0, size=c))
    volt = np.where(is_under, rng.uniform(33.0, 42.0, size=c), rng.uniform(67.2, 74.5, size=c))
    temp = rng.uniform(22.0, 52.0, size=c)
    delta = rng.uniform(30.0, 280.0, size=c)
    mtemp = np.clip(temp + 0.25 * np.abs(curr) + rng.normal(2.0, 3.0, size=c), 20.0, 90.0)
    anom_blocks.append(np.column_stack([soc, volt, curr, temp, delta, soh, mtemp]))

    # 5. Multi-fault compound stress (overheat + imbalance + high current)
    c = counts[4]
    soc = rng.uniform(5.0, 95.0, size=c)
    soh = rng.uniform(65.0, 95.0, size=c)
    curr = rng.uniform(85.0, 165.0, size=c)
    volt = np.clip(48.0 + 0.175 * soc - 0.06 * curr + rng.normal(0.0, 1.5, size=c), 38.0, 66.0)
    temp = rng.uniform(56.0, 85.0, size=c)
    delta = rng.uniform(260.0, 520.0, size=c)
    mtemp = np.clip(temp + rng.uniform(10.0, 30.0, size=c), 55.0, 118.0)
    anom_blocks.append(np.column_stack([soc, volt, curr, temp, delta, soh, mtemp]))

    X_anom = np.vstack(anom_blocks)
    y_anom = np.ones(n_anom, dtype=np.int64)

    X = np.vstack([X_normal, X_anom]).astype(np.float32)
    y = np.concatenate([y_normal, y_anom]).astype(np.int64)

    perm = rng.permutation(len(y))
    return X[perm], y[perm]


def _benchmark_onnx_latency(
    range_session: ort.InferenceSession,
    bms_session: ort.InferenceSession,
    x_range_sample: np.ndarray,
    x_bms_sample: np.ndarray,
    n_warmup: int = 25,
    n_runs: int = 500,
) -> Dict[str, float]:
    """Measure combined CPU inference latency (ms) over n_runs single-sample invocations."""
    r_in = range_session.get_inputs()[0].name
    b_in = bms_session.get_inputs()[0].name

    for _ in range(n_warmup):
        range_session.run(None, {r_in: x_range_sample})
        bms_session.run(None, {b_in: x_bms_sample})

    latencies_ms = np.empty(n_runs, dtype=np.float64)
    for i in range(n_runs):
        t0 = time.perf_counter()
        range_session.run(None, {r_in: x_range_sample})
        bms_session.run(None, {b_in: x_bms_sample})
        latencies_ms[i] = (time.perf_counter() - t0) * 1000.0

    return {
        "runs": n_runs,
        "mean_ms": round(float(np.mean(latencies_ms)), 4),
        "p50_ms": round(float(np.percentile(latencies_ms, 50)), 4),
        "p95_ms": round(float(np.percentile(latencies_ms, 95)), 4),
        "p99_ms": round(float(np.percentile(latencies_ms, 99)), 4),
        "max_ms": round(float(np.max(latencies_ms)), 4),
    }


def train_and_export_all(
    models_dir: Path = DEFAULT_MODELS_DIR,
    n_samples: int = 15000,
    seed: int = SEED,
) -> Dict[str, Any]:
    """Train, export, validate, and benchmark both VoltOS Edge AI ONNX models."""
    models_dir.mkdir(parents=True, exist_ok=True)
    range_onnx_path = models_dir / "range_estimator.onnx"
    bms_onnx_path = models_dir / "bms_anomaly.onnx"
    report_path = models_dir / "benchmark_report.json"

    # 1. Train Smart Dynamic Range Estimator
    logger.info("Generating %d synthetic Vietnam EV range samples (seed=%d)...", n_samples, seed)
    X_r, y_r = generate_range_dataset(n_samples=n_samples, seed=seed)
    X_r_train, X_r_test, y_r_train, y_r_test = train_test_split(
        X_r, y_r, test_size=0.20, random_state=seed
    )

    range_pipeline = Pipeline(
        [
            ("scaler", StandardScaler()),
            (
                "mlp",
                MLPRegressor(
                    hidden_layer_sizes=(48, 24),
                    activation="relu",
                    solver="adam",
                    alpha=1e-4,
                    batch_size=128,
                    learning_rate_init=2e-3,
                    max_iter=300,
                    early_stopping=True,
                    validation_fraction=0.1,
                    n_iter_no_change=15,
                    random_state=seed,
                ),
            ),
        ]
    )
    range_pipeline.fit(X_r_train, y_r_train)

    range_onnx = convert_sklearn(
        range_pipeline,
        name="voltos_range_estimator",
        initial_types=[("float_input", FloatTensorType([None, X_r.shape[1]]))],
        target_opset=ONNX_OPSET,
    )
    onnx.checker.check_model(range_onnx)
    range_onnx_path.write_bytes(range_onnx.SerializeToString())

    # Evaluate via ONNX Runtime (proving exported model matches training)
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 1
    sess_opts.inter_op_num_threads = 1
    range_sess = ort.InferenceSession(
        str(range_onnx_path), sess_options=sess_opts, providers=["CPUExecutionProvider"]
    )
    r_input_name = range_sess.get_inputs()[0].name
    y_r_pred = range_sess.run(None, {r_input_name: X_r_test})[0].reshape(-1)
    y_r_pred = np.maximum(0.0, y_r_pred)

    range_mae = float(mean_absolute_error(y_r_test, y_r_pred))
    range_rmse = float(root_mean_squared_error(y_r_test, y_r_pred))
    range_r2 = float(r2_score(y_r_test, y_r_pred))

    # 2. Train BMS Anomaly Detector
    logger.info("Generating %d synthetic BMS anomaly samples (seed=%d)...", n_samples, seed + 1)
    X_b, y_b = generate_bms_anomaly_dataset(n_samples=n_samples, seed=seed + 1)
    X_b_train, X_b_test, y_b_train, y_b_test = train_test_split(
        X_b, y_b, test_size=0.20, random_state=seed, stratify=y_b
    )

    bms_clf = MLPClassifier(
        hidden_layer_sizes=(48, 24),
        activation="relu",
        solver="adam",
        alpha=1e-4,
        batch_size=128,
        learning_rate_init=2e-3,
        max_iter=300,
        early_stopping=True,
        validation_fraction=0.1,
        n_iter_no_change=15,
        random_state=seed,
    )
    bms_pipeline = Pipeline(
        [
            ("scaler", StandardScaler()),
            ("clf", bms_clf),
        ]
    )
    bms_pipeline.fit(X_b_train, y_b_train)

    bms_onnx = convert_sklearn(
        bms_pipeline,
        name="voltos_bms_anomaly",
        initial_types=[("float_input", FloatTensorType([None, X_b.shape[1]]))],
        options={id(bms_clf): {"zipmap": False}},
        target_opset=ONNX_OPSET,
    )
    onnx.checker.check_model(bms_onnx)
    bms_onnx_path.write_bytes(bms_onnx.SerializeToString())

    bms_sess = ort.InferenceSession(
        str(bms_onnx_path), sess_options=sess_opts, providers=["CPUExecutionProvider"]
    )
    b_input_name = bms_sess.get_inputs()[0].name
    bms_outputs = bms_sess.run(None, {b_input_name: X_b_test})
    y_b_prob = bms_outputs[1][:, 1]
    y_b_pred = (y_b_prob >= 0.5).astype(np.int64)

    bms_acc = float(accuracy_score(y_b_test, y_b_pred))
    bms_prec = float(precision_score(y_b_test, y_b_pred))
    bms_rec = float(recall_score(y_b_test, y_b_pred))
    bms_f1 = float(f1_score(y_b_test, y_b_pred))

    # 3. Latency & Model Size Benchmark
    latency_stats = _benchmark_onnx_latency(
        range_sess,
        bms_sess,
        X_r_test[:1].copy(),
        X_b_test[:1].copy(),
        n_warmup=25,
        n_runs=500,
    )

    range_bytes = range_onnx_path.stat().st_size
    bms_bytes = bms_onnx_path.stat().st_size
    total_bytes = range_bytes + bms_bytes

    report: Dict[str, Any] = {
        "model_version": MODEL_VERSION,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "seed": seed,
        "onnx_opset": ONNX_OPSET,
        "execution_provider": "CPUExecutionProvider",
        "dataset_samples_per_model": n_samples,
        "models": {
            "range_estimator": {
                "path": "models/range_estimator.onnx",
                "size_bytes": range_bytes,
                "size_kb": round(range_bytes / 1024.0, 2),
                "features": RANGE_FEATURE_NAMES,
                "metrics": {
                    "mae_km": round(range_mae, 4),
                    "rmse_km": round(range_rmse, 4),
                    "r2": round(range_r2, 4),
                },
                "targets": {"mae_km_lt": 5.0},
                "passed": range_mae < 5.0,
            },
            "bms_anomaly": {
                "path": "models/bms_anomaly.onnx",
                "size_bytes": bms_bytes,
                "size_kb": round(bms_bytes / 1024.0, 2),
                "features": BMS_ANOMALY_FEATURE_NAMES,
                "metrics": {
                    "accuracy": round(bms_acc, 4),
                    "precision": round(bms_prec, 4),
                    "recall": round(bms_rec, 4),
                    "f1_score": round(bms_f1, 4),
                },
                "targets": {"f1_score_gte": 0.90},
                "passed": bms_f1 >= 0.90,
            },
        },
        "combined_size_bytes": total_bytes,
        "combined_size_mb": round(total_bytes / (1024.0 * 1024.0), 4),
        "size_target_mb_lt": 5.0,
        "latency_cpu_combined": latency_stats,
        "latency_target_p95_ms_lt": 10.0,
        "all_targets_passed": (
            range_mae < 5.0
            and bms_f1 >= 0.90
            and (total_bytes / (1024.0 * 1024.0)) < 5.0
            and latency_stats["p95_ms"] < 10.0
        ),
    }

    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    logger.info("Benchmark report saved to %s", report_path)
    return report


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )
    report = train_and_export_all()
    print(json.dumps(report, indent=2))
    if not report["all_targets_passed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
