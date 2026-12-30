# VoltOS — System Architecture Design

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph ECU["Layer 1: Vehicle ECU / Simulator (Safety-Critical Domain)"]
        SIM["EV Physics & CAN Simulator<br/>(edge-ai-python/simulator)"]
        FI["Fault Injector<br/>(Overheat / Cell Delta / Theft)"]
        FI --> SIM
    end

    subgraph CAN["Vehicle Bus Transport"]
        BUS["Linux SocketCAN (vcan0 / can0)<br/>+ SoftCAN UDP Frame Bridge (Port 9555)"]
    end

    SIM -->|"11-bit CAN Frames<br/>0x101, 0x102, 0x201, 0x202, 0x301"| BUS

    subgraph LINUX["Layer 2: Embedded Linux Smart Cockpit (Infotainment & Edge AI)"]
        subgraph CPP["voltos_core (C++17 Daemon — Port 8080)"]
            CANRX["CAN Receiver & Decoder"]
            COMP["QCVN Compliance &<br/>Safety Guard"]
            AUTH["Vehicle-ID Auth &<br/>HMAC Session Manager"]
            WD["Process Watchdog<br/>(AI Heartbeat Monitor)"]
            HUB["HTTP REST + WebSocket<br/>Telemetry Hub"]
            CANRX --> COMP --> HUB
            AUTH --> HUB
            WD --> HUB
        end

        subgraph AI["voltos_ai (Python + ONNX Runtime)"]
            RNG["range_estimator.onnx<br/>(Smart Dynamic Range)"]
            ANM["bms_anomaly.onnx<br/>(BMS Anomaly Detector)"]
            HB["Watchdog Heartbeat<br/>(every 1000ms)"]
        end

        subgraph KIOSK["cockpit-kiosk (React + TS Web Kiosk — Port 5173)"]
            UI["Automotive Digital Cluster<br/>(Auto Day/Night + ISO 2575)"]
            MLOCK["Motion Lock (>5 km/h)"]
            OVL["Critical Alert Overlay"]
            TBT["Turn-by-Turn + LEZ Card"]
        end
    end

    subgraph MOBILE["Layer 3: React Native Companion App (Expo — Port 8081)"]
        LOGIN["Vehicle-ID + PIN Login"]
        DASH["Vehicle Status & Smart Key"]
        GMAP["Google Maps + Map Adapter<br/>(Turn-by-Turn Streamer)"]
        WARR["e-Warranty & Service"]
        PRIV["Vehicle Info & PDPL Privacy"]
    end

    BUS -->|"16-byte CAN frames"| CANRX
    HUB <-->|"Telemetry / AI Prediction<br/>+ Heartbeat"| AI
    HUB <-->|"WS /ws/cockpit (20Hz)<br/>REST /api/v1/*"| KIOSK
    MOBILE <-->|"Authenticated REST + WS<br/>(Bearer Token scoped to vehicle_id)"| HUB
```

---

## 2. Module-by-Module Technical Design

### 2.1 `core-cpp/` — C++17 Telemetry, Safety & Auth Daemon (`voltos_core`)
Designed with **zero heavy external dependencies** (C++17 STL + POSIX sockets + Linux `<linux/can.h>` + OpenSSL `libcrypto` for SHA-256/HMAC) so it cross-compiles cleanly inside Buildroot for ARM64/ARMv7 embedded boards and builds in seconds on x86_64 Linux.

* **Sub-components:**
  - `can_protocol.hpp / .cpp`: Pure CAN frame encoder/decoder for IDs `0x101`, `0x102`, `0x201`, `0x202`, `0x301` (little-endian packed integer scaling, unit-tested bit-for-bit).
  - `can_transport.hpp / .cpp`: Dual transport supporting Linux `AF_CAN` (`SocketCAN` on `vcan0`/`can0`) AND `SoftCAN` UDP socket (port `9555`) carrying exact 16-byte `struct can_frame` payloads.
  - `compliance_guard.hpp / .cpp`:
    - Loads `config/vehicle_profile.json` and verifies SHA-256 digest against `config/vehicle_profile.sha256`.
    - Enforces `Luật TTATGTĐB 2024` speed/power class limits.
    - Computes `QCVN 14:2024` positive-bias display speed.
    - Evaluates `QCVN 31:2026/BXD` BMS safety rules (`OVERHEAT`, `CELL_IMBALANCE`, `UNDERVOLTAGE`, `OVERVOLTAGE`, `OVERCURRENT`).
  - `auth_manager.hpp / .cpp`:
    - Loads `config/vehicle_registry.json` (Vehicle IDs, VINs, salted SHA-256 PIN hashes, warranty metadata).
    - Implements `POST /api/v1/auth/login` (`vehicle_id` + `pin`) with 5-attempt brute-force lockout (30s cooldown).
    - Issues & verifies HMAC-SHA256 tokens (`base64url(payload).base64url(hmac)`) bound strictly to `vehicle_id`.
  - `watchdog.hpp / .cpp`: Tracks `last_ai_heartbeat_ms`; if `now - last_ai_heartbeat_ms > 3000`, flips `ai_status = "DEGRADED"` and uses deterministic safe fallback range (`soc * nominal_range * mode_factor`).
  - `http_ws_server.hpp / .cpp`: Lightweight multi-threaded POSIX HTTP/1.1 + RFC 6455 WebSocket server (port `8080`) supporting CORS, REST endpoints, and live WebSocket broadcast to `/ws/cockpit` and `/ws/mobile?token=...`.
  - `vehicle_state.hpp / .cpp`: Thread-safe (`std::mutex`) state store combining CAN telemetry, AI predictions, Turn-by-Turn navigation state, Smart Key lock state, privacy consents, warranty claims, and trip summary.

### 2.2 `edge-ai-python/` — EV Physics Simulator & Offline ONNX Edge AI
* **Sub-components:**
  - `voltos_ai/can_codec.py`: Exact mirror of C++ CAN codec (verified via cross-language unit tests).
  - `voltos_ai/simulator.py`: Physics-based EV scooter/moped simulator (acceleration curve, regenerative braking, battery Peukert-like discharge, thermal rise model, Hanoi stop-and-go drive cycle, Fault Injector HTTP control port `8090` + CLI).
  - `voltos_ai/train_models.py`: Generates realistic synthetic Vietnam urban EV telemetry (10,000+ samples covering ECO/NORMAL/SPORT, traffic congestion, heat, rider load, and injected cell/thermal faults), trains:
    1. **Smart Range Estimator** (`GradientBoostingRegressor` / `MLPRegressor` → `models/range_estimator.onnx`)
    2. **BMS Anomaly Detector** (`MLPClassifier` / `IsolationForest` / `Autoencoder` → `models/bms_anomaly.onnx` — using standard ONNX operators supported across all `onnxruntime` versions!)
    and saves real benchmark metrics to `models/benchmark_report.json`.
  - `voltos_ai/inference_daemon.py`: Subscribes to telemetry from `voltos_core` (`:8080`), runs ONNX inference every `500 ms`, posts predictions + heartbeat to `POST /api/v1/internal/ai-update`.

### 2.3 `cockpit-kiosk/` — Automotive Web Kiosk HMI
* **Target Display:** `1024×600` embedded TFT landscape layout (responsive to `800×480` and standard laptop/mobile preview).
* **Sub-components:**
  - `AutomotiveCluster`: Center tabular speedometer + curved SVG Power/Regen arc gauge + drive-mode dynamic glow.
  - `TellTaleBar`: ISO 2575 standardized icons (Left/Right Blinker green, High Beam blue, Ready green, Kickstand/BMS red, Low Battery/AI Warning amber).
  - `BatteryAndAIPanel`: Live SOC %, Pack Temp, Voltage, **AI Dynamic Range (km)** vs Linear Range, `Wh/km` efficiency, **BMS AI Health Badge** (`NORMAL` / `WARNING` / `ANOMALY`), and Watchdog AI status badge (`LIVE` / `DEGRADED`).
  - `TurnByTurnCard`: Split-screen navigation card receiving live Google Maps TBT packets from Mobile App + **Hanoi LEZ Green Zone** badge + nearest charging station distance.
  - `SafetyOverlay & MotionLock`:
    - Red non-dismissible **Critical Alert Overlay** whenever `critical_faults.length > 0`.
    - **Motion Lock** automatically locks settings drawer when `speed_kmh > 5.0`.
  - `DemoControlDeck`: Toggleable simulation bar for live presentation (throttle slider, brake/regen, ECO/NORMAL/SPORT, Day/Night toggle, blinkers, fault injection triggers).

### 2.4 `mobile-app/` — React Native (Expo + TypeScript) Companion App
* **Sub-components:**
  - `AuthScreen`: Vehicle-ID + PIN login (`AVES-VN-2027-0001` / PIN `202701`, plus second demo vehicle `AVES-VN-2027-0002` to demonstrate strict per-vehicle isolation!).
  - `VehicleTab`: Live WebSocket telemetry, Smart Key Lock/Unlock button, Anti-theft vibration alert banner, BMS fault alert, AI Range & SOH cards.
  - `NavigationTab`: `MapProviderAdapter` wrapping **Google Maps** (`EXPO_PUBLIC_GOOGLE_MAPS_API_KEY`) with automatic fallback to **Hanoi LEZ & AVES Swap Station** interactive route simulator; streams live Turn-by-Turn maneuvers to `POST /api/v1/navigation/tbt`.
  - `WarrantyTab`: Digital e-Warranty Card (VIN, Chassis/Motor No., Battery Serial, Expiry countdown), ODO-based maintenance timeline (`1,000 km`, `5,000 km`, `10,000 km`), service history, and interactive warranty/rescue ticket submission (`POST /api/v1/warranty/claim`).
  - `ProfileTab`: Legal EV classification badge (`Luật TTATGTĐB 2024`), OS/Firmware versions, trip summary, and **PDPL 2025 Privacy Switches** (`POST /api/v1/privacy`).

### 2.5 `linux-embedded/` — Embedded Linux Packaging & Buildroot
* `br2-voltos/`: Buildroot external tree (`external.desc`, `Config.in`, `external.mk`, `configs/voltos_rpi4_defconfig`, package definitions for `voltos-core`).
* `systemd/`: `voltos-core.service`, `voltos-ai.service`, `voltos-kiosk.service` (with `WatchdogSec=3`, `Restart=on-failure`, `RestartSec=1`).
* `scripts/setup-vcan.sh`: Loads `vcan` kernel module and brings up `vcan0`.
* `scripts/launch-kiosk.sh`: Launches Chromium in hardened fullscreen Kiosk mode (`--kiosk --noerrdialogs --disable-infobars`).
