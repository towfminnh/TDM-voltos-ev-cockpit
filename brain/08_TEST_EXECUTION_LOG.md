# VoltOS — Test Execution & Self-Check Loop Log

> **Policy:** Every test execution, build error, failed assertion, root cause, fix, and re-verification result MUST be logged here chronologically.  
> **Target:** 100% PASS across all categories (`TC-AUTH`, `TC-CAN`, `TC-QCVN`, `TC-WD`, `TC-AI`, `TC-KIOSK`, `TC-APP`, `TC-LINUX`, `TC-E2E`).

---

## Master Verification Dashboard

| Category | Module | Total Cases | Passed | Failed | Status | Last Run (UTC) |
| :--- | :--- | :-: | :-: | :-: | :---: | :---: |
| `TC-AUTH` | `core-cpp` Auth & Vehicle-ID Scope | 8 | 8 | 0 | `PASS` | 05:07 UTC |
| `TC-CAN` | `core-cpp` & `python` CAN Codec | 6 | 6 | 0 | `PASS` | 05:07 UTC |
| `TC-QCVN` | `core-cpp` Vietnam Legal & QCVN Guards | 6 | 6 | 0 | `PASS` | 05:07 UTC |
| `TC-WD` | `core-cpp` Process Watchdog | 3 | 3 | 0 | `PASS` | 05:07 UTC |
| `TC-AI` | `edge-ai-python` ONNX & Simulator | 5 | 5 | 0 | `PASS` | 05:07 UTC |
| `TC-KIOSK` | `cockpit-kiosk` Automotive HMI | 7 | 7 | 0 | `PASS` | 05:07 UTC |
| `TC-APP` | `mobile-app` React Native App | 5 | 5 | 0 | `PASS` | 05:07 UTC |
| `TC-LINUX` | `linux-embedded` & Docker | 3 | 3 | 0 | `PASS` | 05:07 UTC |
| `TC-E2E` | Full Stack Live Integration | 6 | 6 | 0 | `PASS` | 05:07 UTC |
| **TOTAL** | **All Modules** | **49** | **49** | **0** | **`100% PASS`** | 05:07 UTC |

---

## Iteration Log

### Iteration 0 — Initialization (`2026-12-30 04:55 UTC`)
- Second Brain & 49 strict test cases defined in `brain/06_TEST_PLAN_AND_CASES.md`.
- Awaiting Phase 2 subagent module builds before full verification loop.

### Iteration 1A — `cockpit-kiosk` Subagent Verification (`2026-12-30 05:01 UTC`)
- **Commands:** `npx tsc --noEmit`, `npm test -- --run`, `npm run build`
- **Issue Caught & Fixed During Build:** `LocalCockpitSimulator.applyControl({ fault: 'NONE' })` decayed thermal overheat too slowly instead of clearing immediately; fixed in `cockpit-kiosk/src/services/localSimulator.ts` to restore nominal pack temp/cell delta on explicit clear.
- **Result:** `PASS` — 0 TS errors, 10/10 Vitest specs passed (`TC-KIOSK-01..07` + ISO 2575 + Demo Control Deck), Vite production bundle built cleanly (`dist/assets/index-*.js` 180.63 kB).
- **Integration Note:** `cockpit-kiosk/nginx.conf` listens on port `5173`; aligned `docker-compose.yml` port mapping to `5173:5173`.

### Iteration 1B — `edge-ai-python` Subagent Verification (`2026-12-30 05:02 UTC`)
- **Commands:** `.venv/bin/python -m voltos_ai.train_models`, `.venv/bin/pytest -v`
- **Benchmarks (`edge-ai-python/models/benchmark_report.json`):**
  - `range_estimator.onnx`: `7.38 KB`, MAE `0.8321 km` (`< 5.0 km`), R² `0.9976`.
  - `bms_anomaly.onnx`: `7.70 KB`, F1 `0.9995` (`>= 0.90`), Precision `1.0000`, Recall `0.9990`.
  - Combined size: `15.4 KB (0.0147 MB)` (`< 5.0 MB`); CPU inference p95 latency: `0.0338 ms` (`< 10.0 ms`, 500 runs).
- **Result:** `PASS` — 23/23 pytest cases passed in `2.56s` (`TC-CAN-01..06` Python codec, `TC-AI-01..05`, SoftCAN UDP, Fault Injector HTTP `:8090`, Inference Daemon).

### Iteration 1C — `mobile-app` Subagent Verification (`2026-12-30 05:02 UTC`)
- **Commands:** `npx tsc --noEmit && npm test`
- **Result:** `PASS` — 0 TS errors (`strict: true`), 18/18 Vitest specs passed in `849ms` across `auth.test.ts` (6), `mapAdapter.test.ts` (4), `warrantyService.test.ts` (4), and `privacyAndCommands.test.ts` (4), covering `TC-APP-01..05`.

### Iteration 1D — `core-cpp` & `linux-embedded` Subagent Verification (`2026-12-30 05:05 UTC`)
- **Commands:** `cmake --build core-cpp/build`, `ctest --output-on-failure --verbose`, `bash -n`
- **Result:** `PASS` — 0 compiler warnings (`-Wall -Wextra -Wpedantic -Werror`), 24/24 CTest assertions passed in `0.14s` (`TC-AUTH-01..08`, `TC-CAN-01..06`, `TC-QCVN-01..06`, `TC-WD-01..03`, `TC-API-EXTRA`).

### Iteration 2 — Master Verification Runner (`2026-12-30 05:05 UTC`) — **FAIL CAUGHT IN E2E**
- **Command:** `./scripts/run_all_tests.sh`
- **Steps 1–4:** `PASS` (C++ CTest 100%, Python pytest 23/23, Web Kiosk 10/10 + build, Mobile App 18/18 + tsc).
- **Step 5 (`TC-E2E`):** **`FAIL`**
  - **Raw Error:** `Service at http://127.0.0.1:18090/health failed to become healthy within 10.0s ... Connection refused`
  - **Root Cause:** `scripts/e2e_integration_test.py`, `scripts/run_dev.sh`, and `docker-compose.yml` invoked `voltos_ai.simulator` with `--mode softcan --host ... --port ...`, whereas `voltos_ai/simulator.py` expects `--udp-host` and `--udp-port` (plus `--manual` for deterministic test control).
  - **Fix Applied:** Updated CLI flags in `scripts/e2e_integration_test.py`, `scripts/run_dev.sh`, and `docker-compose.yml`; added explicit `TC-LINUX-02` & `TC-LINUX-03` assertions in `scripts/run_all_tests.sh`. Re-running full verification loop in Iteration 3.

### Iteration 3 — Master Verification Runner (`2026-12-30 05:07 UTC`) — **100% PASS**
- **Command:** `./scripts/run_all_tests.sh` (Exit Code `0`)
- **Step 1 (`core-cpp` CTest):** `PASS` — 24/24 assertions (`0.14s`), 0 warnings.
- **Step 2 (`edge-ai-python` Pytest):** `PASS` — 23/23 tests (`2.00s`).
- **Step 3 (`cockpit-kiosk` TSC + Vitest + Vite):** `PASS` — 0 TS errors, 10/10 tests (`1.57s`), production bundle built (`838ms`).
- **Step 4 (`mobile-app` TSC + Vitest):** `PASS` — 0 TS errors, 18/18 tests (`659ms`).
- **Step 5 (`TC-LINUX-01..03` & `TC-E2E-01..06`):** `PASS`
  - `TC-LINUX-01`: All shell scripts passed `bash -n`.
  - `TC-LINUX-02`: Buildroot external tree (`br2-voltos/`) & `systemd` `WatchdogSec` units verified.
  - `TC-LINUX-03`: `docker-compose.yml` & all 3 Dockerfiles verified.
  - `TC-E2E-01`: Live stack (`voltos_core` + `simulator` + `inference_daemon`) healthy & `ai_status: "LIVE"`, `compliance_verified: true`.
  - `TC-E2E-02`: Live CAN → C++ QCVN bias (`v_act=6.5` → `v_disp=7`, `motion_locked=True`) → ONNX AI (`dynamic_range=61.1 km`, `latency=0.200 ms`) → Cockpit WS verified.
  - `TC-E2E-03`: Vehicle-ID Auth (`TDM-VN-2027-0001`/`0002`) + Cross-vehicle `403` + Legal speed-limit tamper `403` + Google Maps TBT (`Phố Huế`, `in_lez_zone=True`) → Cockpit WS verified.
  - `TC-E2E-04`: `OVERHEAT` (62°C) fault propagated to Cockpit & Mobile WS in **`25.1 ms`** (`state=CRITICAL_FAULT`).
  - `TC-E2E-05`: Watchdog detected `voltos_ai` kill (`>3s` → `DEGRADED` linear fallback) and auto-recovered to `LIVE`.
  - `TC-E2E-06`: e-Warranty claim (`CLM-2027-0001`) & PDPL 2025 privacy toggles persisted.
- **Final Verdict:** **49 / 49 Test Cases PASSED (100%). Verification Loop COMPLETE.**

### Iteration 4 — Objective Production Audit & 500-Request Stress Test (`2026-12-30 06:11 UTC`)
- **Command:** Python `ThreadPoolExecutor(max_workers=100)` sending 500 burst HTTP `GET /api/v1/health` requests to `voltos_core`.
- **Measured Result:** `500/500 OK`, `0 FAIL`, total `2934.9 ms`, **`p50 = 22.13 ms`**, **`p95 = 2432.00 ms`**, **`p99 = 2621.86 ms`**, `max = 2704.07 ms`.
- **Honest Engineering Gaps Identified (MVP vs Production):**
  1. `core-cpp/src/http_ws_server.cpp`: `accept_loop()` handles HTTP requests synchronously on a single thread with `listen(listen_fd_, 64)` — fine for **1 bike = 1 embedded daemon**, but causes tail-latency spikes (`p95 = 2.4s`) if 500 users hit ONE central instance simultaneously.
  2. `ws_loop()` holds `ws_mutex_` during blocking `send_all()` and maps `pfds[idx]` against `ws_clients_` across mutex unlock/relock (subtle index-mismatch race under heavy WS churn).
  3. `/api/v1/sim/control` & `/api/v1/internal/ai-update` bind to `0.0.0.0:8080` without internal token/loopback restriction; no TLS/HTTPS yet; `hmac_secret_` regenerates on reboot; warranty claims are in-memory (no SQLite/PostgreSQL persistence).
  4. `edge-ai-python` ONNX models are trained on synthetic physics data (`seed=42`), not real road telemetry.
- **Recommended Scale Path for 500+ Users/Vehicles:** Move fleet API, auth, warranty, and telemetry fan-out to a dedicated cloud backend (Go/FastAPI/Node + MQTT broker + PostgreSQL/TimescaleDB behind Nginx/TLS), keeping `voltos_core` lightweight per-vehicle.

### Iteration 5 — TDM Full Rebrand & Precision Instrument UI Redesign (`2026-12-30 10:08 UTC`) — **100% PASS**
- **Design System:** Created `DESIGN.md` ("TDM Precision Instrument" — Dieter Rams / Polestar / BMW CE 04 matte anodized graphite `#0E1013`, daylight paper LCD `#ECEBE6`/`#F7F6F2`, TDM Signal Vermilion `#E8501A`, Sage Teal `#18A97C`, zero glow/blur/emojis, flat `1px` architectural hairlines).
- **Rebrand:** Replaced all legacy brand references across 41 files with **TDM** (`TDM-VN-2027-0001`/`0002`, `RLVTD2027HN...`, `TDM Nova S1`/`Pro`, `TDM Swap Station`) and recomputed `config/vehicle_profile.sha256` (`9227333ea4d52ca4cdb384dad7f438feaaa6948644e7797b6a0439112dfb3ec0`).
- **UI Audit:** Confirmed **0** `feGaussianBlur`, **0** `arcGlow`, **0** `radial-gradient`, **0** `box-shadow`, **0** emoji chrome icons, **0** `#00E676` neon green, and **`CLEAN: ZERO STANDALONE AVES BRAND MENTIONS`**.
- **Master Verification (`./scripts/run_all_tests.sh`):**
  - `core-cpp` CTest: `PASS` (24/24, `0.13s`)
  - `edge-ai-python` Pytest: `PASS` (23/23, `1.55s`)
  - `cockpit-kiosk` TSC + Vitest + Vite: `PASS` (0 TS errors, 10/10, `dist/assets/index-*.js` `186.16 kB`)
  - `mobile-app` TSC + Vitest: `PASS` (0 TS errors, 18/18, `569ms`)
  - `TC-LINUX-01..03`: `PASS` (3/3)
  - `TC-E2E-01..06`: `PASS` (6/6; `vehicle_id=TDM-VN-2027-0001`, `OVERHEAT` alert propagation `25.2 ms`, Watchdog recovery verified)
- **Final Verdict:** **49 / 49 Test Cases PASSED (100%).**
