"""Offline ONNX Runtime Edge AI Predictor for VoltOS Smart Cockpit.

Loads `models/range_estimator.onnx` and `models/bms_anomaly.onnx` locally on CPU
(zero cloud dependency, compliant with Vietnam PDPL 2025 Privacy by Design).
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional, Union

import numpy as np
import onnxruntime as ort

from voltos_ai.can_codec import RideMode
from voltos_ai.train_models import DEFAULT_MODELS_DIR, MODEL_VERSION

ANOMALY_WARNING_THRESHOLD = 0.35
ANOMALY_CRITICAL_THRESHOLD = 0.70
NOMINAL_RANGE_AT_100_SOC_KM = 100.0
NOMINAL_PACK_CAPACITY_WH = 2400.0


@dataclass(frozen=True)
class PredictionResult:
    """Structured Edge AI prediction matching POST /api/v1/internal/ai-update."""

    dynamic_range_km: float
    linear_range_km: float
    wh_per_km: float
    anomaly_score: float
    bms_ai_status: str  # "NORMAL" | "WARNING" | "ANOMALY"
    inference_latency_ms: float
    model_version: str = MODEL_VERSION

    def to_ai_update_payload(self, timestamp_ms: Optional[int] = None) -> Dict[str, Any]:
        ts = timestamp_ms if timestamp_ms is not None else int(time.time() * 1000)
        return {
            "dynamic_range_km": self.dynamic_range_km,
            "linear_range_km": self.linear_range_km,
            "wh_per_km": self.wh_per_km,
            "anomaly_score": self.anomaly_score,
            "bms_ai_status": self.bms_ai_status,
            "inference_latency_ms": self.inference_latency_ms,
            "model_version": self.model_version,
            "timestamp_ms": ts,
        }


class EdgeAIPredictor:
    """CPU-only ONNX Runtime wrapper for Smart Range & BMS Anomaly inference."""

    def __init__(
        self,
        range_model_path: Optional[Union[str, Path]] = None,
        bms_model_path: Optional[Union[str, Path]] = None,
        models_dir: Optional[Union[str, Path]] = None,
    ) -> None:
        base_dir = Path(models_dir) if models_dir is not None else DEFAULT_MODELS_DIR
        self.range_model_path = (
            Path(range_model_path)
            if range_model_path is not None
            else base_dir / "range_estimator.onnx"
        )
        self.bms_model_path = (
            Path(bms_model_path)
            if bms_model_path is not None
            else base_dir / "bms_anomaly.onnx"
        )

        if not self.range_model_path.exists():
            raise FileNotFoundError(f"Range ONNX model not found: {self.range_model_path}")
        if not self.bms_model_path.exists():
            raise FileNotFoundError(f"BMS Anomaly ONNX model not found: {self.bms_model_path}")

        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = 1
        sess_opts.inter_op_num_threads = 1

        self._range_sess = ort.InferenceSession(
            str(self.range_model_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )
        self._bms_sess = ort.InferenceSession(
            str(self.bms_model_path),
            sess_options=sess_opts,
            providers=["CPUExecutionProvider"],
        )

        self._range_input_name = self._range_sess.get_inputs()[0].name
        self._bms_input_name = self._bms_sess.get_inputs()[0].name

    @staticmethod
    def classify_anomaly_score(score: float) -> str:
        if score >= ANOMALY_CRITICAL_THRESHOLD:
            return "ANOMALY"
        if score >= ANOMALY_WARNING_THRESHOLD:
            return "WARNING"
        return "NORMAL"

    def predict(
        self,
        *,
        soc_pct: float,
        soh_pct: float,
        ride_mode: Union[int, str, RideMode],
        speed_kmh: float,
        throttle_pct: float,
        power_w: float,
        pack_voltage_v: float,
        pack_current_a: float,
        pack_temp_c: float,
        cell_delta_mv: float,
        cycle_count: float = 42.0,
        motor_temp_c: float = 38.0,
    ) -> PredictionResult:
        """Run both ONNX models on a single telemetry sample and return structured output."""
        mode_num = float(int(RideMode.from_value(ride_mode)))

        range_features = np.array(
            [
                [
                    float(soc_pct),
                    float(soh_pct),
                    mode_num,
                    float(speed_kmh),
                    float(throttle_pct),
                    float(power_w),
                    float(pack_temp_c),
                    float(cycle_count),
                ]
            ],
            dtype=np.float32,
        )

        bms_features = np.array(
            [
                [
                    float(soc_pct),
                    float(pack_voltage_v),
                    float(pack_current_a),
                    float(pack_temp_c),
                    float(cell_delta_mv),
                    float(soh_pct),
                    float(motor_temp_c),
                ]
            ],
            dtype=np.float32,
        )

        t0 = time.perf_counter()
        range_out = self._range_sess.run(None, {self._range_input_name: range_features})
        bms_out = self._bms_sess.run(None, {self._bms_input_name: bms_features})
        latency_ms = (time.perf_counter() - t0) * 1000.0

        raw_range = float(np.asarray(range_out[0]).reshape(-1)[0])
        if soc_pct <= 0.1:
            dynamic_range_km = 0.0
        else:
            dynamic_range_km = max(0.0, min(150.0, raw_range))

        linear_range_km = max(0.0, (float(soc_pct) / 100.0) * NOMINAL_RANGE_AT_100_SOC_KM)

        usable_wh = NOMINAL_PACK_CAPACITY_WH * (max(0.0, float(soc_pct)) / 100.0) * (
            max(50.0, float(soh_pct)) / 100.0
        )
        if dynamic_range_km > 0.5:
            wh_per_km = max(12.0, min(120.0, usable_wh / dynamic_range_km))
        else:
            wh_per_km = 28.0

        # Extract anomaly class (1) probability robustly
        probs = np.asarray(bms_out[1], dtype=np.float64)
        if probs.ndim == 2 and probs.shape[1] >= 2:
            anomaly_score = float(probs[0, 1])
        else:
            anomaly_score = float(probs.reshape(-1)[-1])
        anomaly_score = max(0.0, min(1.0, anomaly_score))

        bms_ai_status = self.classify_anomaly_score(anomaly_score)

        return PredictionResult(
            dynamic_range_km=round(dynamic_range_km, 2),
            linear_range_km=round(linear_range_km, 2),
            wh_per_km=round(wh_per_km, 2),
            anomaly_score=round(anomaly_score, 4),
            bms_ai_status=bms_ai_status,
            inference_latency_ms=round(latency_ms, 3),
            model_version=MODEL_VERSION,
        )

    def predict_from_snapshot(self, snapshot: Dict[str, Any]) -> PredictionResult:
        """Parse canonical TelemetrySnapshot JSON from GET /api/v1/telemetry/raw."""
        vcu = snapshot.get("vcu", {})
        bms = snapshot.get("bms", {})

        return self.predict(
            soc_pct=float(bms.get("soc_pct", 80.0)),
            soh_pct=float(bms.get("soh_pct", 97.0)),
            ride_mode=vcu.get("ride_mode", "NORMAL"),
            speed_kmh=float(vcu.get("actual_speed_kmh", vcu.get("speed_kmh", 0.0))),
            throttle_pct=float(vcu.get("throttle_pct", 0.0)),
            power_w=float(vcu.get("power_w", 0.0)),
            pack_voltage_v=float(bms.get("pack_voltage_v", 60.0)),
            pack_current_a=float(bms.get("pack_current_a", 0.0)),
            pack_temp_c=float(bms.get("pack_temp_c", 32.0)),
            cell_delta_mv=float(bms.get("cell_delta_mv", 25.0)),
            cycle_count=float(bms.get("cycle_count", 42.0)),
            motor_temp_c=float(vcu.get("motor_temp_c", 35.0)),
        )
