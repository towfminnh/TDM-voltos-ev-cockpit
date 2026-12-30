# VoltOS — Embedded Linux Smart Cockpit OS, Edge AI & Connected Companion Ecosystem

[![C++17](https://img.shields.io/badge/Core-C%2B%2B17%20%2F%20SocketCAN-00599C?logo=cplusplus)](./core-cpp)
[![Edge AI](https://img.shields.io/badge/Edge%20AI-ONNX%20Runtime%20(0.034ms%20p95)-5C3EE8?logo=onnx)](./edge-ai-python)
[![Web Kiosk](https://img.shields.io/badge/Cockpit-React%20%2B%20TS%20Web%20Kiosk-61DAFB?logo=react)](./cockpit-kiosk)
[![React Native](https://img.shields.io/badge/Mobile-React%20Native%20(Expo)-000020?logo=expo)](./mobile-app)
[![Embedded Linux](https://img.shields.io/badge/Target-Embedded%20Linux%20%2F%20Buildroot-FCC624?logo=linux)](./linux-embedded)
[![Tests](https://img.shields.io/badge/Verification-49%2F49%20Test%20Cases%20PASS-22C55E)](./brain/08_TEST_EXECUTION_LOG.md)

**VoltOS** is an end-to-end **Embedded Linux Smart Cockpit OS + Offline Edge AI + Connected Companion App** MVP engineered for **smart electric two-wheelers in Vietnam** (aligned with Vietnam's 2024–2027 EV traffic laws, technical standards, Hanoi Low Emission Zones, and Personal Data Protection Law).

---

## 1. System Architecture

VoltOS enforces **Safety-Critical Domain Separation**: real-time powertrain/BMS telemetry originates from the ECU layer over **11-bit CAN Bus** (`SocketCAN` on Linux / `SoftCAN` UDP fallback for portable simulation), while Embedded Linux runs isolated processes for telemetry, compliance guards, offline ONNX Edge AI, and the automotive Web Kiosk HMI—supervised by a process Watchdog.

```mermaid
flowchart LR
    SIM["EV Physics & CAN Simulator<br/>(Python + Fault Injector :8090)"] -->|"SocketCAN (vcan0)<br/>or SoftCAN UDP :9555"| CORE["voltos_core (C++17 :8080)<br/>CAN Decoder • QCVN Guards<br/>Vehicle-ID Auth • Watchdog • WS Hub"]
    CORE <-->|"REST Polling + Heartbeat<br/>(500 ms)"| AI["voltos_ai (Python ONNX)<br/>range_estimator.onnx<br/>bms_anomaly.onnx"]
    CORE -->|"WS /ws/cockpit (20 Hz)"| KIOSK["cockpit-kiosk (React + TS :5173)<br/>Automotive Digital Cluster<br/>Day/Night • Motion Lock • TBT"]
    APP["mobile-app (React Native Expo)<br/>Vehicle-ID Login • Google Maps TBT<br/>e-Warranty • PDPL 2025 Privacy"] <-->|"Bearer Token REST +<br/>WS /ws/mobile?token=..."| CORE
```

> Full sequence diagrams, state machines, CAN bit layouts, and API schemas are maintained in the project's **Second Brain** under [`brain/00_INDEX.md`](./brain/00_INDEX.md).

---

## 2. Key MVP Capabilities

| Layer | Directory | Highlights |
| :--- | :--- | :--- |
| **C++17 Core Daemon** | [`core-cpp/`](./core-cpp) | Zero-warning C++17 (`-Wall -Wextra -Wpedantic -Werror`), dual `SocketCAN`/`SoftCAN` transport, SHA-256 verified vehicle profile, `QCVN 14/31` guards, **Vehicle-ID + PIN** salted SHA-256 & HMAC-SHA256 scoped auth (5-attempt lockout, cross-vehicle `403`), `3000 ms` AI Watchdog with deterministic fallback, POSIX HTTP/1.1 + RFC 6455 WebSocket server. |
| **Offline Edge AI & EV Simulator** | [`edge-ai-python/`](./edge-ai-python) | Physics-based EV scooter/moped CAN simulator + HTTP Fault Injector (`OVERHEAT`, `CELL_IMBALANCE`, `OVERCURRENT`, `THEFT_VIBRATION`); two real ONNX models trained on 15,000 synthetic Vietnam urban drive samples running 100% offline on CPU. |
| **Automotive Web Kiosk** | [`cockpit-kiosk/`](./cockpit-kiosk) | Luxury-EV inspired `1024×600` Digital Cockpit: **Auto Day/Night Mode** (OLED dark + Vietnam midday high-contrast daylight), `ECO`/`NORMAL`/`SPORT` dynamic themes, curved SVG Power/Regen arc gauge, ISO 2575 tell-tales, **Motion Lock (`>5 km/h`)**, non-dismissible red **Critical BMS Fault Overlay**, **Turn-by-Turn + Hanoi LEZ** card, and collapsible Demo Control Deck. |
| **React Native Companion App** | [`mobile-app/`](./mobile-app) | Expo SDK 52 + TypeScript app: **Vehicle-ID + PIN Login** (`AVES-VN-2027-0001` / `202701`), live telemetry & Smart Key Lock/Unlock, **Google Maps → Smart Cockpit Turn-by-Turn** via `MapProviderAdapter` (with Hanoi LEZ & AVES Swap Station fallback), **e-Warranty & ODO Maintenance** + claim submission, and **PDPL 2025 Privacy** controls. |
| **Embedded Linux Packaging** | [`linux-embedded/`](./linux-embedded) | Buildroot external tree (`br2-voltos/` + `voltos_rpi4_defconfig`), `systemd` service units with `WatchdogSec=3`, `vcan0` setup script, and hardened Chromium Kiosk launcher. |
| **Second Brain & Test Logs** | [`brain/`](./brain) | Complete architecture, rules, regulatory compliance matrix, flow diagrams, 49 strict test cases, live progress tracker, and full test-loop execution log. |

---

## 3. Vietnam Regulatory & Policy Compliance Matrix (2024–2027)

| Regulation / Standard | Requirement | VoltOS Implementation |
| :--- | :--- | :--- |
| **Luật Trật tự, ATGT đường bộ 2024** (`36/2024/QH15`) | Electric Moped (`xe gắn máy điện`) ≤ 4 kW, ≤ 50 km/h; prohibits unauthorized speed/power modification. | Signed `config/vehicle_profile.json` verified via SHA-256; legal limit clamping & `403 LEGAL_LIMIT_VIOLATION` on tamper attempts. |
| **QCVN 14:2024/BGTVT** | Speedometer must never under-report speed (`v_actual <= v_disp <= 1.1*v_actual + 4`). | Positive bias transform (`ceil(v * 1.03)`) in `core-cpp` + ISO 2575 compliant tell-tale colors. |
| **QCVN 30:2026/BXD & QCVN 31:2026/BXD** | Strict EV motor & battery thermal/electrical safety warnings (effective `09/10/2026`). | Deterministic C++ safety thresholds (`T >= 55°C`, `ΔV >= 0.30V`, `I > 120A`) + ONNX BMS Anomaly Detector → `25.1 ms` end-to-end alert propagation. |
| **Nghị định 168/2024/NĐ-CP** | Heavy penalties for phone handling while riding. | Glanceable Turn-by-Turn cockpit display + automatic **Motion Lock** disabling settings when `speed > 5 km/h`. |
| **Luật Bảo vệ dữ liệu cá nhân 2025** (`91/2025/QH15`) | Explicit consent & protection for personal location/telemetry data (effective `01/01/2026`). | 100% offline Edge AI (`offline_ai_only: true`), explicit PDPL privacy switches in Mobile App, Vehicle-ID scoped HMAC auth. |
| **Vùng phát thải thấp (LEZ) Hà Nội** (`01/01/2027`) | Expands petrol vehicle restrictions in Hoàn Kiếm & Cửa Nam. | Live LEZ Green Zone indicator & nearest AVES battery-swap/charging station routing in Mobile App & Cockpit. |

---

## 4. Measured Benchmarks & Verification Proof

All metrics below are directly measured on CPU and logged in [`edge-ai-python/models/benchmark_report.json`](./edge-ai-python/models/benchmark_report.json) and [`brain/08_TEST_EXECUTION_LOG.md`](./brain/08_TEST_EXECUTION_LOG.md):

| Metric | Target | Measured Result | Status |
| :--- | :---: | :---: | :---: |
| Combined ONNX model size (`range_estimator` + `bms_anomaly`) | `< 5.0 MB` | **`15.4 KB` (`0.0147 MB`)** | PASS |
| Smart Range Estimator held-out MAE | `< 5.0 km` | **`0.832 km` (`R² = 0.9976`)** | PASS |
| BMS Anomaly Detector held-out F1 score | `>= 0.90` | **`0.9995`** (`Precision 1.000`, `Recall 0.999`) | PASS |
| Edge AI CPU inference latency (p95, 500 runs) | `< 10.0 ms` | **`0.0338 ms`** | PASS |
| Critical BMS `OVERHEAT` fault E2E latency (Sim → CAN → C++ → WS) | `< 150 ms` | **`25.1 ms`** | PASS |
| Automated Verification Suite (9 categories, 49 test cases) | `100%` | **49 / 49 PASS** (C++ 24/24, Pytest 23/23, Kiosk 10/10, Mobile 18/18, E2E 6/6) | PASS |

---

## 5. Quickstart (Run & Verify in One Command)

### Demo Credentials (Vehicle-ID Bound Authentication)
| Vehicle ID | Model | Legal Class | Demo PIN |
| :--- | :--- | :--- | :---: |
| `AVES-VN-2027-0001` | AVES Nova S1 | Electric Moped (≤4 kW, ≤50 km/h) | `202701` |
| `AVES-VN-2027-0002` | AVES Nova Pro | Electric Motorcycle (>4 kW, ≤85 km/h) | `202702` |

### Run Full Stack Locally
```bash
./scripts/run_dev.sh
# Open Smart Cockpit Web Kiosk: http://localhost:5173
# Start React Native Companion App:
cd mobile-app && cp .env.example .env && npm install && npx expo start
```

### Run via Docker Compose
```bash
docker compose up --build
```

### Run the Complete 9-Category Verification Suite
```bash
./scripts/run_all_tests.sh
```

> See [`docs/DEMO_SCRIPT.md`](./docs/DEMO_SCRIPT.md) for the 3-minute live evaluation walkthrough.

---

## 6. Future Roadmap (Post-MVP)

- **Phase 2 — Edge Vision & Urban Safety ADAS:** Lightweight rear/front camera inference (YOLO-Nano/MobileNet) for blind-spot alerts, close-proximity warning, and Vietnamese traffic sign recognition (100% on-device per PDPL 2025).
- **Phase 3 — Secure A/B OTA & Fleet Telemetry:** Cryptographically signed A/B partition OTA updates (`RAUC`/`Mender`) with automatic rollback, plus anonymized fleet BMS health analytics.
- **Phase 4 — Hardware-in-the-Loop (HIL) & Vietnamese Voice Assistant:** Native deployment on Raspberry Pi / Automotive SoC with physical `MCP2515` CAN transceiver and offline helmet-Bluetooth Vietnamese voice commands.
- **Phase 5 — Commercial Licensed Vietnam Maps:** Production switch of `MapProviderAdapter` from MVP Google Maps to licensed Vietnamese providers (VietMap / Goong) or audited self-hosted MapLibre offline tiles ensuring full compliance with Vietnam's Law on Surveying and Mapping.
