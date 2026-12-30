"""VoltOS Edge AI Inference & Watchdog Heartbeat Daemon (`voltos_ai`).

Polls `GET /api/v1/telemetry/raw` from `voltos_core` (:8080) every 500 ms,
executes offline ONNX Runtime inference (`range_estimator.onnx` +
`bms_anomaly.onnx`), and posts predictions + heartbeat to
`POST /api/v1/internal/ai-update`.

Handles SIGINT and SIGTERM gracefully.
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import threading
import time
from pathlib import Path
from typing import Any, Optional

import requests

from voltos_ai.predictor import EdgeAIPredictor, PredictionResult
from voltos_ai.train_models import DEFAULT_MODELS_DIR

logger = logging.getLogger(__name__)


class InferenceDaemon:
    """Periodic ONNX inference & watchdog heartbeat client for voltos_core."""

    def __init__(
        self,
        core_url: str = "http://127.0.0.1:8080",
        interval_ms: int = 500,
        models_dir: Optional[Path] = None,
        http_timeout_sec: float = 2.0,
        predictor: Optional[EdgeAIPredictor] = None,
    ) -> None:
        self.core_url = core_url.rstrip("/")
        self.interval_sec = max(0.05, interval_ms / 1000.0)
        self.http_timeout_sec = http_timeout_sec
        self.predictor = (
            predictor
            if predictor is not None
            else EdgeAIPredictor(models_dir=models_dir or DEFAULT_MODELS_DIR)
        )
        self._session = requests.Session()
        self._stop_event = threading.Event()
        self.success_count = 0
        self.error_count = 0

    @property
    def telemetry_url(self) -> str:
        return f"{self.core_url}/api/v1/telemetry/raw"

    @property
    def ai_update_url(self) -> str:
        return f"{self.core_url}/api/v1/internal/ai-update"

    def step_once(self) -> Optional[PredictionResult]:
        """Execute one poll -> ONNX inference -> POST ai-update cycle."""
        try:
            resp = self._session.get(self.telemetry_url, timeout=self.http_timeout_sec)
            resp.raise_for_status()
            snapshot = resp.json()
        except (requests.RequestException, ValueError) as exc:
            self.error_count += 1
            logger.warning("Failed to fetch telemetry from %s: %s", self.telemetry_url, exc)
            return None

        prediction = self.predictor.predict_from_snapshot(snapshot)
        payload = prediction.to_ai_update_payload()

        try:
            post_resp = self._session.post(
                self.ai_update_url,
                json=payload,
                timeout=self.http_timeout_sec,
            )
            post_resp.raise_for_status()
            self.success_count += 1
            logger.debug(
                "AI update posted: range=%.1fkm anomaly=%.3f (%s) latency=%.2fms",
                prediction.dynamic_range_km,
                prediction.anomaly_score,
                prediction.bms_ai_status,
                prediction.inference_latency_ms,
            )
            return prediction
        except requests.RequestException as exc:
            self.error_count += 1
            logger.warning("Failed to post AI update to %s: %s", self.ai_update_url, exc)
            return None

    def stop(self) -> None:
        """Signal the daemon loop to exit cleanly."""
        self._stop_event.set()

    def close(self) -> None:
        self._session.close()

    def run_forever(self) -> None:
        """Run periodic inference loop until stop() or SIGINT/SIGTERM."""
        logger.info(
            "VoltOS Edge AI Inference Daemon started: core=%s interval=%.0fms",
            self.core_url,
            self.interval_sec * 1000.0,
        )
        try:
            while not self._stop_event.is_set():
                t0 = time.perf_counter()
                self.step_once()
                elapsed = time.perf_counter() - t0
                sleep_for = self.interval_sec - elapsed
                if sleep_for > 0:
                    self._stop_event.wait(sleep_for)
        finally:
            self.close()
            logger.info(
                "VoltOS Edge AI Inference Daemon stopped cleanly (sent=%d, errors=%d).",
                self.success_count,
                self.error_count,
            )


def main() -> None:
    parser = argparse.ArgumentParser(description="VoltOS Offline ONNX Edge AI Inference Daemon")
    parser.add_argument(
        "--core-url",
        default=os.environ.get("VOLTOS_CORE_URL", "http://127.0.0.1:8080"),
        help="voltos_core HTTP base URL (default: http://127.0.0.1:8080)",
    )
    parser.add_argument(
        "--interval-ms",
        type=int,
        default=int(os.environ.get("VOLTOS_AI_INTERVAL_MS", "500")),
        help="Polling & heartbeat interval in milliseconds (default: 500)",
    )
    parser.add_argument(
        "--models-dir",
        type=Path,
        default=Path(os.environ.get("VOLTOS_MODELS_DIR", str(DEFAULT_MODELS_DIR))),
        help="Directory containing range_estimator.onnx and bms_anomaly.onnx",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    daemon = InferenceDaemon(
        core_url=args.core_url,
        interval_ms=args.interval_ms,
        models_dir=args.models_dir,
    )

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %d; shutting down inference daemon...", signum)
        daemon.stop()

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)
    daemon.run_forever()


if __name__ == "__main__":
    main()
