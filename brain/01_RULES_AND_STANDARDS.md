# VoltOS — Engineering Rules, Coding Standards & Governance

> **Mandatory Reading for Coordinator and All Subagents.**  
> Violations of any MUST rule block merge/completion in the verification loop.

---

## 1. Architecture Invariants (Non-Negotiable)

1. **Safety-Critical Separation:**
   - Embedded Linux (`core-cpp`, `edge-ai-python`, `cockpit-kiosk`) NEVER directly drives motor PWM or physical braking; it consumes telemetry from the ECU/BMS layer over **CAN Bus** (`SocketCAN` on Linux, with deterministic `SoftCAN` TCP/UDP fallback for container/CI environments).
   - Process isolation: `voltos_core` (C++), `voltos_ai` (Python ONNX), `voltos_sim` (Python CAN Simulator), and `cockpit-kiosk` (Web Kiosk) run as independent OS processes monitored by `systemd` / Watchdog heartbeats.
2. **Fail-Safe & Watchdog:**
   - If `edge-ai-python` stalls or crashes (no heartbeat > `3000 ms`), `core-cpp` MUST set `ai_status = "DEGRADED"`, fall back to deterministic linear range estimation, and emit a watchdog alert without interrupting speedometer/SOC/BMS alerts.
3. **Vietnam Regulatory Compliance Invariants:**
   - **Speedometer Positive Bias (`QCVN 14:2024/BGTVT`):** Displayed speed MUST satisfy `v_actual <= v_display <= 1.1 * v_actual + 4 km/h` (implemented as `ceil(v_actual * 1.03)` when `v_actual > 0`, `0` when `v_actual == 0`). Never display lower than actual wheel speed.
   - **Vehicle Class Lock (`Luật TTATGTĐB 2024`):** `config/vehicle_profile.json` is verified via SHA-256 digest (`config/vehicle_profile.sha256`). For `ELECTRIC_MOPED` (xe gắn máy điện), `max_power_w <= 4000` and `max_speed_kmh <= 50`. Any runtime attempt to override limits above legal class ceiling MUST be rejected and logged as a tamper event.
   - **BMS Critical Safety (`QCVN 31:2026/BXD`):** Pack temperature `>= 55.0 °C`, cell voltage delta `>= 0.30 V`, pack voltage `< 42.0 V` or `> 67.2 V`, or discharge current `> 120 A` MUST trigger `CRITICAL_FAULT` immediately, overriding every non-safety UI screen.
   - **Motion Lock (`Nghị định 168/2024/NĐ-CP` HMI Safety):** When `speed_kmh > 5.0`, the cockpit MUST lock settings/configuration panels (`motion_locked = true`) and restrict UI to glanceable driving telemetry + Turn-by-Turn navigation.
   - **Privacy by Design (`Luật Bảo vệ dữ liệu cá nhân 2025`):** All Edge AI inference runs 100% locally offline. GPS/telemetry sharing to cloud/external logs defaults to explicit opt-in consent (`privacy_consent.gps_logging`).
4. **Vehicle-ID Authentication & Binding:**
   - Every vehicle has a unique `vehicle_id` (format `AVES-VN-2027-XXXX`), `vin`, and hashed `pairing_pin` (salted SHA-256) in `config/vehicle_registry.json`.
   - Companion App login requires `vehicle_id` + `pin` → returns a signed HMAC-SHA256 bearer session token scoped strictly to `vehicle_id`.
   - All privileged endpoints (`/api/v1/vehicle/command`, `/api/v1/navigation/tbt`, `/api/v1/privacy`, `/api/v1/warranty/claim`) and private telemetry WS channels MUST validate the bearer token and verify `token.vehicle_id == target_vehicle_id`.
   - Brute-force protection: 5 consecutive failed PIN attempts lock login for that `vehicle_id` for 30 seconds (configurable in tests).

---

## 2. Code Quality & Language Standards

### C++ (`core-cpp/`)
- **Standard:** C++17 (`-std=c++17 -Wall -Wextra -Wpedantic -Werror` where practical; zero compiler warnings).
- **Build System:** CMake `>= 3.20` with `CTest` enabled.
- **Dependencies:** Minimal standard library + POSIX sockets + Linux `<linux/can.h>` + single-header/lightweight JSON or self-contained clean JSON parser/serializer + OpenSSL (`libcrypto`) for SHA-256/HMAC-SHA256 (avoid bloated external network frameworks that break cross-compilation on Buildroot!).
- **Memory & Thread Safety:** RAII everywhere, `std::mutex`/`std::atomic` for shared telemetry state, no raw `new`/`delete`, graceful `SIGINT`/`SIGTERM` shutdown.
- **Comments & Docstrings:** Brief doc comments on public classes/functions explaining invariants and units (`km/h`, `°C`, `mV`, `mA`).

### Python (`edge-ai-python/`)
- **Version:** Python 3.12+, strict type hints (`typing`), PEP 8 formatting.
- **ML/ONNX:** Models MUST be genuinely trained on realistic synthetic Vietnam urban EV telemetry, exported to `.onnx` files (`models/range_estimator.onnx`, `models/bms_anomaly.onnx`), and executed via `onnxruntime.InferenceSession` (CPUExecutionProvider).
- **Determinism:** Fixed random seeds (`seed=42`) so training & benchmarks are 100% reproducible.
- **Testing:** `pytest` covering physics simulator, CAN encode/decode, model accuracy, inference latency (`< 10 ms` p95), model size (`< 5 MB`), fault injection, and watchdog heartbeat.

### TypeScript / React Web Kiosk (`cockpit-kiosk/`)
- **Stack:** React 18 + Vite + TypeScript (`strict: true`).
- **Design System:** Automotive Digital Cockpit aesthetic (high contrast, `tabular-nums`, crisp SVG gauges, Auto Day/Night Mode, `ECO/NORMAL/SPORT` dynamic palettes, ISO 2575 compliant tell-tales).
- **Resilience:** Reconnecting WebSocket client with visual connection badge + offline/demo fallback mode so the UI never shows a blank crash screen.
- **Testing:** `vitest` + `@testing-library/react` verifying Day/Night switching, Motion Lock (`> 5 km/h`), Critical Fault Overlay priority, Turn-by-Turn display + LEZ alert, ISO 2575 indicator states.

### React Native Companion App (`mobile-app/`)
- **Stack:** Expo (React Native) + TypeScript (`strict: true`).
- **Screens:** Vehicle-ID Login screen + 4 bottom tabs (`Vehicle`, `Navigation`, `Warranty`, `Profile & Privacy`).
- **Map Adapter:** Clean `MapProviderAdapter` interface supporting Google Maps API (`EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`) with automatic fallback to Vietnam Hanoi Route Simulator (Hoàn Kiếm / Cửa Nam LEZ + AVES charging/swap stations) when no key is configured.
- **Testing:** `jest` (or `vitest`/unit tests for services, auth, map adapter, warranty calculator, and screen logic) + `tsc --noEmit` zero errors.

---

## 3. Subagent Ownership Boundaries (Zero Overlap Rule)

Each subagent ONLY creates/edits files within its assigned directories:

| Subagent | Owned Paths | Read-Only Reference |
| :--- | :--- | :--- |
| `cpp-core-engineer` | `core-cpp/**`, `config/**`, `linux-embedded/**` | `brain/**` |
| `edge-ai-engineer` | `edge-ai-python/**` | `brain/**`, `config/**` |
| `cockpit-kiosk-engineer` | `cockpit-kiosk/**` | `brain/**`, `config/**` |
| `mobile-app-engineer` | `mobile-app/**` | `brain/**`, `config/**` |
| **Coordinator (Main Agent)** | `brain/**`, `docs/**`, `scripts/**`, `docker-compose.yml`, `README.md`, cross-module fixes after subagents finish | Everything |

---

## 4. Definition of Done (DoD)

A module is **DONE** only when:
1. Code compiles / typechecks with **zero errors**.
2. All unit tests for that module run and **100% PASS**.
3. Cross-module End-to-End integration tests run against live services and **100% PASS**.
4. Every test run, failure, fix, and final PASS proof is recorded in [`08_TEST_EXECUTION_LOG.md`](./08_TEST_EXECUTION_LOG.md).
5. [`07_PROGRESS_TRACKER.md`](./07_PROGRESS_TRACKER.md) reflects 100% completion.
