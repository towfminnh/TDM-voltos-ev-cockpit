# VoltOS — 3-Minute Live Evaluation & Interview Demo Script

Use this step-by-step script when presenting **VoltOS** to the AVES R&D evaluation panel.

---

## 1. One-Command Startup

```bash
# Option A — Local Linux / WSL2 / macOS
./scripts/run_dev.sh

# Option B — Docker Compose
docker compose up --build
```

Services started:
- **C++17 Core (`voltos_core`):** `http://localhost:8080` (REST + WebSocket + SoftCAN UDP `:9555`)
- **EV Physics Simulator & Fault Injector:** `http://localhost:8090`
- **Offline ONNX Edge AI Daemon:** Polling `:8080` every `500 ms`
- **Smart Cockpit Web Kiosk:** `http://localhost:5173`
- **React Native Companion App:** `cd mobile-app && npx expo start`

---

## 2. Demo Walkthrough (3 Minutes)

1. **0:00–0:35 — Safety-First Automotive Cockpit & Vietnam Legal Compliance**
   - Open `http://localhost:5173` (1024×600 automotive TFT view).
   - Point out the **SHA-256 Verified Vehicle Profile** (`ELECTRIC_MOPED`: ≤ 4 kW, ≤ 50 km/h per *Luật TTATGTĐB 2024*), **ISO 2575 tell-tales**, and **Auto Day/Night Mode** (toggle ambient lux to show OLED Night Mode vs High-Contrast Daylight Mode for Vietnam midday sun).
   - Open the **Demo Control Deck**, pull throttle in `ECO` → `SPORT` mode: show **QCVN 14:2024 positive speed bias**, curved **Power/Regen SVG arc**, and automatic **Motion Lock** locking Settings above `5 km/h` (*Nghị định 168/2024*).

2. **0:35–1:15 — Offline Edge AI (Smart Range + BMS Anomaly Detection)**
   - Show the **Edge AI Panel** running `range_estimator.onnx` + `bms_anomaly.onnx` locally on CPU (`15.4 KB` combined, `0.034 ms` p95 latency, 100% offline per *Luật BVDLCN 2025*).
   - Switch `ECO` → `SPORT` with aggressive throttle: watch **AI Dynamic Range** drop realistically below naive Linear Range as `Wh/km` rises.

3. **1:15–1:55 — Vehicle-ID Scoped Companion App & Google Maps Turn-by-Turn**
   - On the **React Native App**, log in with Vehicle ID `AVES-VN-2027-0001` + PIN `202701` (highlight 5-attempt brute-force lockout & cross-vehicle `403` isolation against `AVES-VN-2027-0002`).
   - Open the **Navigation** tab, choose **Hồ Hoàn Kiếm, Hà Nội** (Google Maps API via `MapProviderAdapter` with automatic Hanoi LEZ fallback), tap **Start Navigation**: the **Turn-by-Turn Card + Hanoi LEZ Green Zone Badge + nearest AVES Swap Station** immediately appears on the Linux cockpit screen.
   - Briefly showcase the **e-Warranty** tab (VIN, battery serial, ODO milestones, rescue ticket) and **PDPL 2025 Privacy** switches.

4. **1:55–2:30 — Critical BMS Fault Override (`QCVN 31:2026/BXD`)**
   - Inject **`OVERHEAT` (62°C)** from the Demo Deck (or `POST /sim/fault`).
   - Within `< 150 ms`, a non-dismissible **RED Critical Fault Overlay** (`BMS_OVERHEAT`) overrides the entire cockpit above the map, and a critical alert pushes simultaneously to the Companion App.

5. **2:30–3:00 — Watchdog Fail-Safe & Auto-Recovery**
   - Kill `voltos_ai` (or toggle AI stall): after `3.0 s`, the C++ Watchdog switches `ai_status` to **`DEGRADED`** with deterministic linear range fallback—while **speedometer, SOC, and BMS safety alerts stay 100% live**. Restarting `voltos_ai` automatically recovers to **`LIVE`**.
