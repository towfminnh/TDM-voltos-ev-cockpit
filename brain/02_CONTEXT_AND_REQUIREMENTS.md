# VoltOS — Context, Vietnam Regulatory Matrix & Requirements

---

## 1. Strategic & R&D Context (AVES Management Trainee 2027 — R&D Track)

- **Target Company:** Công ty Cổ phần Công nghệ và Năng lượng Xanh AVES (founded 09/09/2026; Hanoi HQ; 250B VND / 30,000 m² EV factory & R&D Tech Lab in Hưng Yên; launching first smart e-bikes & e-motorcycles in Summer 2027).
- **R&D Leadership Alignment:** AVES R&D focuses on smart EV architecture, BMS/powertrain electronics, IoT connectivity, Edge AI, and Vietnamese urban rider UX.
- **Core Problem Solved by VoltOS:**
  1. **Cost vs. Intelligence Trade-off:** Two-wheeler EVs cannot afford expensive automotive-grade Android head units with dedicated 4G+full map rendering on low-tier models. VoltOS runs on lightweight Embedded Linux, offloading heavy Google Maps routing to the rider's smartphone and streaming ultra-lightweight Turn-by-Turn packets.
  2. **Range Anxiety in Vietnam Urban Traffic:** Linear `SOC × nominal_range` fails drastically in Hanoi/HCMC stop-and-go traffic, heat, and aggressive throttle usage. VoltOS runs an offline **Edge AI Smart Range Estimator** directly on CAN telemetry.
  3. **Battery Safety & Thermal Runaway Prevention:** Real-time **Edge AI BMS Anomaly Detection** paired with deterministic C++ hard-limit guards aligns with Vietnam's tightened battery standards (`QCVN 31:2026/BXD`).
  4. **Regulatory & Data Privacy Readiness:** Built from day one around Vietnam's 2024–2027 EV laws, Hanoi's Low Emission Zone (LEZ) expansion (effective 01/01/2027), and Personal Data Protection Law (`Luật 91/2025/QH15`).

---

## 2. Vietnam Legal & Technical Regulatory Compliance Matrix (2024–2027)

| Legal / Standard Reference | Effective Date | Key Requirement | VoltOS Technical Implementation |
| :--- | :--- | :--- | :--- |
| **Luật Trật tự, ATGT đường bộ 2024** (`36/2024/QH15`) | `01/01/2025` | Classifies EVs: E-bike (≤250W, ≤25 km/h), Electric Moped / Xe gắn máy điện (≤4 kW, ≤50 km/h, ≥16 yrs, plate required), Electric Motorcycle / Xe mô tô điện (>4 kW or >50 km/h, ≥18 yrs, license A1/A). Prohibits illegal speed/power modification. | Signed `config/vehicle_profile.json` + SHA-256 verification in `core-cpp`. Hard-clamps speed/power telemetry ceilings & rejects unauthorized limit-unlock commands. |
| **QCVN 14:2024/BGTVT** *(and 2026 BXD revision)* | `01/01/2025` | Mandatory visible speedometer & odometer; speedometer must NOT under-report actual speed (`v_actual <= v_disp <= 1.1*v_actual + 4 km/h`); standardized tell-tale warning indicators. | `core-cpp` applies `QCVN` positive bias transform (`ceil(v * 1.03)`). `cockpit-kiosk` uses ISO 2575 compliant colors (Red/Amber/Green/Blue) & tabular high-contrast numerals. |
| **QCVN 30:2026/BXD** (EV Motors) & **QCVN 31:2026/BXD** (EV Batteries/REESS) | `09/10/2026` | Strict electrical shock protection, thermal safety, over-voltage/under-voltage/over-temperature BMS protection & warnings. | Deterministic C++ safety thresholds (`T >= 55°C`, `ΔV_cell >= 0.30V`, `I > 120A`) + ONNX BMS Anomaly Detector + non-dismissible red Critical Alert Overlay on Cockpit & push alert to Mobile App. |
| **Nghị định 168/2024/NĐ-CP** (Traffic Safety Penalties) | `01/01/2025` | Strictly penalizes holding/using mobile phones while riding motorcycles. | Built-in Turn-by-Turn display on cockpit + automatic **Motion Lock** (`speed > 5 km/h` disables settings & complex touch interactions). |
| **Luật Bảo vệ dữ liệu cá nhân 2025** (`91/2025/QH15`) | `01/01/2026` | GPS location, trip history, and telemetry linked to an individual require explicit user consent and security controls. | **Privacy by Design**: 100% offline Edge AI inference; explicit privacy consent switches in React Native App; Vehicle-ID + PIN scoped HMAC authentication. |
| **Luật Đo đạc và Bản đồ** (Digital Maps & Sovereignty) | Active | Commercial digital maps in Vietnam must accurately reflect national sovereignty (Hoàng Sa, Trường Sa) and official boundaries. | `MapProviderAdapter` architecture: MVP supports Google Maps on mobile + TBT streaming; documented migration path to licensed VN providers (VietMap/Goong) or audited MapLibre self-hosted tiles. |
| **Vùng phát thải thấp (LEZ) Hà Nội** | Expanded `01/01/2027` | Restricts petrol vehicles (especially ride-hailing petrol motorbikes) in Hoàn Kiếm & Cửa Nam core zones. | Companion App & Cockpit Turn-by-Turn include **Hanoi LEZ Green Zone indicator** and nearest EV charging/battery-swap station routing. |

---

## 3. Functional Requirements (MVP)

### FR-01: Vehicle-ID Authentication & Pairing
- Each vehicle is registered with unique `vehicle_id` (e.g., `AVES-VN-2027-0001`, `AVES-VN-2027-0002`), `vin`, `model_name`, `vehicle_class`, and salted SHA-256 `pairing_pin_hash`.
- User logs into the React Native Companion App by entering `Vehicle ID` + `PIN`.
- Backend (`core-cpp`) validates credentials, enforces brute-force lockout (5 fails → 30s lock), and issues a signed HMAC-SHA256 token bound to that `vehicle_id`.
- Cockpit Kiosk displays current paired owner status / Vehicle ID badge without exposing credentials.

### FR-02: CAN Bus Telemetry Ingestion & EV Simulation
- Support standard 11-bit CAN frames (`0x101` VCU/Motor, `0x102` Controls/Indicators, `0x201` BMS Pack, `0x202` BMS Cells/Health, `0x301` Security/IMU).
- Dual transport: Native Linux `SocketCAN` (`vcan0`/`can0`) + `SoftCAN` UDP/TCP frame bridge (exact same 16-byte `can_frame` binary layout) for cloud/Docker portability.
- Fault Injection interface to trigger realistic failures on demand: `OVERHEAT`, `CELL_IMBALANCE`, `OVERCURRENT`, `THEFT_VIBRATION`, `CLEAR_FAULTS`.

### FR-03: Edge AI Inference (Offline ONNX)
- **Smart Range Estimator (`range_estimator.onnx`):** Predicts realistic remaining km and `Wh/km` from rolling window telemetry (`soc`, `avg_speed`, `throttle_variance`, `ambient_temp`, `pack_temp`, `ride_mode`, `load_kg`).
- **BMS Anomaly Detector (`bms_anomaly.onnx`):** Computes anomaly score (`0.0–1.0`) and health status (`NORMAL`, `WARNING`, `ANOMALY`) from `pack_voltage`, `pack_current`, `pack_temp`, `cell_delta_v`, `soc`.
- Inference p95 latency `< 10 ms` on CPU; total model artifacts `< 5 MB`.

### FR-04: Automotive-Grade Web Kiosk Cockpit
- Fullscreen automotive Digital Cockpit (`1024×600` primary target, responsive down to `800×480` and desktop).
- **Auto Day/Night Mode** (toggleable + simulated ambient lux sensor threshold).
- **Dynamic Drive Mode Palettes:** `ECO` (Emerald), `NORMAL` (Electric Cyan/Blue), `SPORT` (Crimson/Amber).
- **Motion Lock (`speed > 5 km/h`)** locks settings drawer; **Critical Fault Overlay** overrides all views on BMS critical fault.
- **Turn-by-Turn Panel** displays live navigation packets from Mobile App + Hanoi LEZ zone badge.
- **Embedded Demo Deck** (collapsible) to test throttle, mode, day/night, turn signals, faults, and watchdog simulation live.

### FR-05: React Native Companion App
- **Auth Screen:** Login with `Vehicle ID` + `PIN` (pre-filled quick-select demo Vehicle IDs + manual entry, validation, logout, session persistence).
- **Tab 1 — Vehicle Status & Control:** Real-time telemetry (SOC, SOH, AI Dynamic Range, Pack Temp, Speed, ODO, Kickstand, Locked status), Remote Lock/Unlock, Anti-theft vibration alert, BMS fault push banner.
- **Tab 2 — Navigation (Google Maps → Cockpit):** Google Maps integration via `MapProviderAdapter` (supports `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` + fallback Hanoi LEZ & AVES Swap Station routing), real-time Turn-by-Turn step streaming to Smart Cockpit.
- **Tab 3 — Warranty & Maintenance (e-Warranty):** Digital warranty card (VIN, Frame/Motor No., Battery Serial, Vehicle & Battery expiry dates), maintenance schedule milestones by ODO, service history log, submit warranty/roadside-rescue request.
- **Tab 4 — Vehicle Info & Privacy:** Legal vehicle classification (`Luật 2024`), firmware/OS version, trip history summary, PDPL 2025 privacy toggles (GPS history, telemetry sharing, diagnostic logs) synced to vehicle core.

### FR-06: Embedded Linux Deployment Artifacts
- Buildroot external layer (`linux-embedded/br2-voltos/`), `systemd` service units with `WatchdogSec=3s`, `vcan0` setup script, Chromium Kiosk launcher script, and `docker-compose.yml`.

---

## 4. Non-Functional Requirements

| Metric | Strict Target |
| :--- | :--- |
| Core telemetry refresh rate | `10–20 Hz` (50–100 ms per broadcast) |
| BMS critical fault propagation latency | `< 150 ms` from CAN frame to Cockpit overlay |
| Edge AI ONNX inference latency (p95) | `< 10 ms` per sample on CPU |
| Total ONNX model size | `< 5 MB` combined |
| Watchdog AI-stall detection | `<= 3.0 s` with automatic safe fallback |
| C++ compiler warnings | `0` warnings under `-Wall -Wextra` |
| TypeScript errors (`cockpit-kiosk` & `mobile-app`) | `0` errors under `tsc --noEmit` |
| Test Pass Rate | `100%` PASS across Unit + Integration + E2E suites |
