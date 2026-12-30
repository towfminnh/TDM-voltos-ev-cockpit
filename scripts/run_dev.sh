#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDS=()

cleanup() {
  echo ""
  echo "[VoltOS] Shutting down services..."
  for pid in "${PIDS[@]:-}"; do
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
  echo "[VoltOS] All services stopped."
}
trap cleanup INT TERM EXIT

CORE_BIN="$ROOT_DIR/core-cpp/build/voltos_core"
if [[ ! -x "$CORE_BIN" ]]; then
  echo "[VoltOS] Building C++ core..."
  cmake -S "$ROOT_DIR/core-cpp" -B "$ROOT_DIR/core-cpp/build"
  cmake --build "$ROOT_DIR/core-cpp/build" -j"$(nproc)"
fi

PY_BIN="$ROOT_DIR/edge-ai-python/.venv/bin/python"
if [[ ! -x "$PY_BIN" ]]; then
  PY_BIN="python3"
fi

echo "[VoltOS] Starting voltos_core (C++ :8080, SoftCAN UDP :9555)..."
"$CORE_BIN" --port 8080 --softcan-port 9555 --config-dir "$ROOT_DIR/config" &
PIDS+=($!)
sleep 1

echo "[VoltOS] Starting EV Physics CAN Simulator (HTTP :8090 -> SoftCAN :9555)..."
(cd "$ROOT_DIR/edge-ai-python" && "$PY_BIN" -m voltos_ai.simulator --udp-host 127.0.0.1 --udp-port 9555 --http-port 8090) &
PIDS+=($!)

echo "[VoltOS] Starting Offline ONNX Edge AI Inference Daemon..."
(cd "$ROOT_DIR/edge-ai-python" && "$PY_BIN" -m voltos_ai.inference_daemon --core-url http://127.0.0.1:8080) &
PIDS+=($!)

echo "[VoltOS] Starting Smart Cockpit Web Kiosk (:5173)..."
(cd "$ROOT_DIR/cockpit-kiosk" && npm run dev -- --host 0.0.0.0 --port 5173) &
PIDS+=($!)

echo ""
echo "================================================================"
echo "  VoltOS Full Stack Running"
echo "  - C++ Core API / WS : http://localhost:8080"
echo "  - Simulator API     : http://localhost:8090"
echo "  - Web Kiosk Cockpit : http://localhost:5173"
echo "  - Demo Vehicle ID   : AVES-VN-2027-0001  |  PIN: 202701"
echo "  Press Ctrl+C to stop all services."
echo "================================================================"

wait
