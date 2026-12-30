#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "================================================================"
echo "  VoltOS Master Verification Runner (All 9 Test Categories)"
echo "================================================================"

echo ""
echo "[1/5] C++ Core Build & CTest (TC-AUTH, TC-CAN, TC-QCVN, TC-WD)"
cmake -S "$ROOT_DIR/core-cpp" -B "$ROOT_DIR/core-cpp/build"
cmake --build "$ROOT_DIR/core-cpp/build" -j"$(nproc)"
ctest --test-dir "$ROOT_DIR/core-cpp/build" --output-on-failure

echo ""
echo "[2/5] Python Edge AI & Simulator Pytest (TC-CAN, TC-AI)"
(cd "$ROOT_DIR/edge-ai-python" && .venv/bin/pytest -v)

echo ""
echo "[3/5] Web Kiosk Typecheck, Vitest & Vite Build (TC-KIOSK)"
(cd "$ROOT_DIR/cockpit-kiosk" && npx tsc --noEmit && npm test -- --run && npm run build)

echo ""
echo "[4/5] React Native Companion App Typecheck & Tests (TC-APP)"
(cd "$ROOT_DIR/mobile-app" && npx tsc --noEmit && npm test)

echo ""
echo "[5/5] Embedded Linux Checks (TC-LINUX-01..03) & Live End-to-End Integration (TC-E2E-01..06)"
bash -n "$ROOT_DIR/scripts/run_dev.sh"
bash -n "$ROOT_DIR/scripts/run_all_tests.sh"
bash -n "$ROOT_DIR/linux-embedded/scripts/setup-vcan.sh"
bash -n "$ROOT_DIR/linux-embedded/scripts/launch-kiosk.sh"
echo "[PASS] TC-LINUX-01: All shell scripts passed bash -n"

# TC-LINUX-02: Validate Buildroot external tree & systemd WatchdogSec units
for f in \
  linux-embedded/br2-voltos/external.desc \
  linux-embedded/br2-voltos/Config.in \
  linux-embedded/br2-voltos/external.mk \
  linux-embedded/br2-voltos/configs/voltos_rpi4_defconfig \
  linux-embedded/br2-voltos/package/voltos-core/Config.in \
  linux-embedded/br2-voltos/package/voltos-core/voltos-core.mk \
  linux-embedded/systemd/voltos-core.service \
  linux-embedded/systemd/voltos-ai.service \
  linux-embedded/systemd/voltos-kiosk.service; do
  test -s "$ROOT_DIR/$f" || { echo "[FAIL] Missing or empty $f"; exit 1; }
done
grep -q "WatchdogSec=" "$ROOT_DIR/linux-embedded/systemd/voltos-core.service"
grep -q "WatchdogSec=" "$ROOT_DIR/linux-embedded/systemd/voltos-ai.service"
grep -q "Restart=" "$ROOT_DIR/linux-embedded/systemd/voltos-kiosk.service"
echo "[PASS] TC-LINUX-02: Buildroot external tree & systemd WatchdogSec verified"

# TC-LINUX-03: Validate docker-compose.yml references existing Dockerfiles & expected ports
"$ROOT_DIR/edge-ai-python/.venv/bin/python" -c "
from pathlib import Path
text = Path('$ROOT_DIR/docker-compose.yml').read_text()
for req in ['core-cpp/Dockerfile', '8080:8080', '9555:9555/udp', '5173:5173', 'voltos-core', 'voltos-simulator', 'voltos-ai', 'cockpit-kiosk']:
    assert req in text, f'Missing {req} in docker-compose.yml'
for df in ['core-cpp/Dockerfile', 'edge-ai-python/Dockerfile', 'cockpit-kiosk/Dockerfile']:
    assert Path('$ROOT_DIR', df).exists(), f'Missing {df}'
print('[PASS] TC-LINUX-03: docker-compose.yml & all Dockerfiles verified')
"

"$ROOT_DIR/edge-ai-python/.venv/bin/python" "$ROOT_DIR/scripts/e2e_integration_test.py"

echo ""
echo "================================================================"
echo "  ALL VOLTOS TEST SUITES PASSED 100%"
echo "================================================================"
