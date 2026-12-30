# VoltOS — Operational Flows, State Machines & Exact Protocol Contracts

> **SINGLE SOURCE OF TRUTH FOR ALL SUBAGENTS.**  
> Every CAN ID, byte offset, REST endpoint, HTTP status code, JSON key, and WebSocket event MUST match this specification verbatim.

---

## 1. Operational Flow Diagrams

### 1.1 Vehicle-ID Login & Scoped Session Binding Flow

```mermaid
sequenceDiagram
    autonumber
    actor Rider as Rider (React Native App)
    participant Core as voltos_core (C++ :8080)
    participant Reg as config/vehicle_registry.json
    participant Kiosk as cockpit-kiosk (Web Kiosk)

    Rider->>Core: POST /api/v1/auth/login { vehicle_id, pin }
    Core->>Reg: Lookup vehicle_id & salted SHA-256 PIN hash
    alt Vehicle ID not found
        Core-->>Rider: 401 Unauthorized { error: "INVALID_CREDENTIALS" }
    else Account locked (>= 5 failed attempts in 30s)
        Core-->>Rider: 429 Too Many Requests { error: "ACCOUNT_LOCKED", retry_after_sec }
    else PIN mismatch
        Core->>Core: Increment failed_attempts[vehicle_id]
        Core-->>Rider: 401 Unauthorized { error: "INVALID_CREDENTIALS", attempts_remaining }
    else PIN valid
        Core->>Core: Reset failed_attempts & generate HMAC-SHA256 token<br/>scoped strictly to vehicle_id (exp: 24h)
        Core-->>Rider: 200 OK { token, vehicle_id, vin, model_name, owner_name, expires_at }
        Core-->>Kiosk: WS telemetry update { paired_app_connected: true, vehicle_id }
    end

    Note over Rider,Core: Subsequent Privileged Requests (Command / TBT / Privacy / Warranty)
    Rider->>Core: POST /api/v1/vehicle/command<br/>Authorization: Bearer <token><br/>{ vehicle_id, command: "LOCK" }
    Core->>Core: Verify HMAC signature, expiry, and token.vehicle_id == body.vehicle_id
    alt Token missing / invalid / expired
        Core-->>Rider: 401 Unauthorized
    else token.vehicle_id != target vehicle_id (Cross-vehicle attempt)
        Core-->>Rider: 403 Forbidden { error: "VEHICLE_SCOPE_MISMATCH" }
    else Authorized
        Core-->>Rider: 200 OK { status: "APPLIED", locked: true }
        Core-->>Kiosk: WS telemetry broadcast { locked: true }
    end
```

---

### 1.2 CAN Bus Ingestion → QCVN Compliance → Telemetry Broadcast Flow

```mermaid
sequenceDiagram
    autonumber
    participant Sim as EV Simulator (Python)
    participant Bus as SocketCAN (vcan0) / SoftCAN (:9555)
    participant Core as voltos_core (C++ :8080)
    participant AI as voltos_ai (Python ONNX)
    participant Kiosk as cockpit-kiosk (WS)

    loop Every 50ms (20 Hz)
        Sim->>Bus: Send CAN Frames (0x101, 0x102, 0x201, 0x202, 0x301)
        Bus->>Core: Receive 16-byte struct can_frame
        Core->>Core: Decode fields & apply QCVN 14 positive speed bias<br/>v_disp = (v_act > 0) ? ceil(v_act * 1.03) : 0
        Core->>Core: Clamp power/speed to signed vehicle_profile.json (Luật 2024)
        Core->>Core: Evaluate QCVN 31:2026 BMS critical thresholds
        Core->>Core: Compute motion_locked = (v_disp > 5.0)
        Core-->>Kiosk: Broadcast Telemetry JSON via /ws/cockpit
    end

    loop Every 500ms (2 Hz)
        AI->>Core: GET /api/v1/telemetry/raw
        Core-->>AI: Rolling telemetry metrics
        AI->>AI: Run range_estimator.onnx + bms_anomaly.onnx (<10ms CPU)
        AI->>Core: POST /api/v1/internal/ai-update<br/>{ dynamic_range_km, wh_per_km, anomaly_score, bms_ai_status, latency_ms, timestamp_ms }
        Core->>Core: Refresh Watchdog heartbeat (ai_status = "LIVE")
    end
```

---

### 1.3 Critical BMS Fault Injection → Safety Override Flow

```mermaid
sequenceDiagram
    autonumber
    participant Demo as Demo Control / Fault Injector
    participant Sim as EV Simulator
    participant Core as voltos_core (C++)
    participant Kiosk as cockpit-kiosk
    participant App as React Native App

    Demo->>Sim: POST /sim/fault { fault: "OVERHEAT", pack_temp_c: 62.0 }
    Sim->>Core: CAN 0x201 (pack_temp = 62.0°C)
    Core->>Core: QCVN 31 Guard triggers CRITICAL_FAULT: "BMS_OVERHEAT"
    Core->>Core: Force state = CRITICAL_FAULT & derate power limit
    par Safety Broadcast (<150ms)
        Core-->>Kiosk: WS telemetry { critical_faults: ["BMS_OVERHEAT"], state: "CRITICAL_FAULT" }
        Kiosk->>Kiosk: Render non-dismissible RED Critical Alert Overlay above Map/Settings
    and Mobile Push Alert
        Core-->>App: WS mobile event { type: "ALERT", severity: "CRITICAL", code: "BMS_OVERHEAT" }
        App->>App: Display high-priority warning banner + Rescue CTA
    end
```

---

### 1.4 Cockpit & Vehicle Operational State Machine

```mermaid
stateDiagram-v2
    [*] --> LOCKED : Ignition Off / Remote Lock
    LOCKED --> THEFT_ALARM : IMU Vibration Detected (CAN 0x301)
    THEFT_ALARM --> LOCKED : Owner Clears Alarm via App
    LOCKED --> PARKED : Smart Key / Valid Auth Unlock

    PARKED --> DRIVING : Kickstand Up & Speed > 5 km/h<br/>(Motion Lock ACTIVATED)
    DRIVING --> PARKED : Speed <= 5 km/h<br/>(Settings Unlocked)

    PARKED --> CRITICAL_FAULT : BMS Overheat / Cell Delta / Overcurrent
    DRIVING --> CRITICAL_FAULT : BMS Overheat / Cell Delta / Overcurrent
    CRITICAL_FAULT --> PARKED : Fault Cleared & Speed == 0

    PARKED --> LOCKED : Remote Lock (speed == 0)
```

---

### 1.5 Google Maps (Mobile App) → Turn-by-Turn & Hanoi LEZ Stream Flow

```mermaid
sequenceDiagram
    autonumber
    actor Rider as Rider (React Native App)
    participant Adapter as MapProviderAdapter<br/>(Google Maps API / VN Fallback)
    participant Core as voltos_core (C++ :8080)
    participant Kiosk as cockpit-kiosk

    Rider->>Adapter: Select Destination (e.g., Hồ Hoàn Kiếm / AVES Swap Station)
    Adapter->>Adapter: Fetch route via Google Directions API (if key set)<br/>or Hanoi Route Engine fallback + check LEZ Geofence
    Adapter-->>Rider: Render route polyline, LEZ badge & steps on phone
    Rider->>Core: POST /api/v1/navigation/tbt (Bearer Token)<br/>{ active: true, destination, maneuver: "TURN_RIGHT", distance_m: 180,<br/>street_name: "Phố Huế", eta_min: 12, in_lez_zone: true, nearest_station }
    Core->>Core: Validate token vehicle_id & store navigation state
    Core-->>Kiosk: WS broadcast includes navigation payload
    Kiosk->>Kiosk: Slide open lightweight Turn-by-Turn Card + LEZ Green Badge
```

---

### 1.6 Watchdog Heartbeat & Auto-Recovery Flow

```mermaid
sequenceDiagram
    autonumber
    participant AI as voltos_ai (Python ONNX)
    participant Core as voltos_core Watchdog
    participant Kiosk as cockpit-kiosk

    Note over AI,Core: Normal Operation
    AI->>Core: POST /api/v1/internal/ai-update (every 500ms)
    Core->>Core: watchdog.ai_status = "LIVE"

    Note over AI: AI process hangs or crashes (SIGKILL)
    Core->>Core: Elapsed > 3000ms without heartbeat
    Core->>Core: watchdog.ai_status = "DEGRADED"<br/>Activate deterministic linear range fallback
    Core-->>Kiosk: WS telemetry { ai: { status: "DEGRADED", fallback_active: true } }
    Kiosk->>Kiosk: Show Amber "AI Fallback" badge; Speedometer & BMS alerts remain 100% unaffected

    Note over AI: systemd / supervisor restarts voltos_ai
    AI->>Core: POST /api/v1/internal/ai-update (heartbeat resumes)
    Core->>Core: watchdog.ai_status = "LIVE", fallback_active = false
    Core-->>Kiosk: WS telemetry { ai: { status: "LIVE", fallback_active: false } }
```

---

## 2. Exact CAN Bus Protocol Specification (11-bit Standard IDs)

All multi-byte integers are **Little-Endian**. Frame size is always **8 data bytes** (`can_dlc = 8`), wrapped in standard Linux 16-byte `struct can_frame` (`uint32_t can_id`, `uint8_t can_dlc`, `uint8_t pad[3]`, `uint8_t data[8]`).

| CAN ID | Source | Rate | Byte Layout (8 bytes) |
| :--- | :--- | :---: | :--- |
| **`0x101`** | VCU / Motor | 20 Hz | `B0..B1`: `uint16` `speed_x10` (`km/h × 10`)<br/>`B2..B3`: `int16` `power_w` (Watts; negative = Regen braking)<br/>`B4`: `uint8` `ride_mode` (`0=ECO, 1=NORMAL, 2=SPORT`)<br/>`B5`: `uint8` `throttle_pct` (`0..100`)<br/>`B6..B7`: `uint16` `motor_temp_x10` (`°C × 10`) |
| **`0x102`** | Controls / ODO | 10 Hz | `B0`: `uint8` bitmask (`bit0=left_turn, bit1=right_turn, bit2=high_beam, bit3=ready, bit4=kickstand_down, bit5=brake_active, bit6=charging`)<br/>`B1..B4`: `uint32` `odometer_x10` (`km × 10`)<br/>`B5..B6`: `uint16` `trip_x10` (`km × 10`)<br/>`B7`: `uint8` `ambient_lux_pct` (`0..100`; `<35` triggers Auto Night Mode) |
| **`0x201`** | BMS Pack | 10 Hz | `B0..B1`: `uint16` `soc_x10` (`% × 10`, `0..1000`)<br/>`B2..B3`: `uint16` `pack_voltage_x10` (`V × 10`, e.g., `600 = 60.0V`)<br/>`B4..B5`: `int16` `pack_current_x10` (`A × 10`, positive = discharge, negative = regen/charge)<br/>`B6..B7`: `int16` `pack_temp_x10` (`°C × 10`) |
| **`0x202`** | BMS Health | 2 Hz | `B0..B1`: `uint16` `soh_x10` (`% × 10`, e.g., `965 = 96.5%`)<br/>`B2..B3`: `uint16` `cell_delta_mv` (millivolts, e.g., `320 = 0.32V`)<br/>`B4..B5`: `uint16` `cycle_count`<br/>`B6`: `uint8` `bms_hw_fault_mask` (`bit0=overheat, bit1=cell_imbalance, bit2=overcurrent, bit3=undervoltage, bit4=overvoltage`)<br/>`B7`: `uint8` `load_kg` (estimated payload kg) |
| **`0x301`** | Security / IMU | 5 Hz | `B0`: `uint8` `imu_vibration_level` (`0..100`; `>= 70` while locked triggers `THEFT_ALARM`)<br/>`B1`: `uint8` `tilt_angle_deg` (`0..90`)<br/>`B2..B7`: reserved (`0`) |

---

## 3. Exact REST API & WebSocket Specification (`voltos_core` on `:8080`)

### 3.1 Demo Vehicle Registry (`config/vehicle_registry.json`)
- **Vehicle 1 (Default Active Cockpit):**
  - `vehicle_id`: `"AVES-VN-2027-0001"`
  - `vin`: `"RLVAV2027HN000001"`
  - `model_name`: `"AVES Nova S1"`
  - `vehicle_class`: `"ELECTRIC_MOPED"` (≤ 4000W, ≤ 50 km/h per Luật 2024)
  - `demo_pin`: `"202701"` (stored ONLY as salted SHA-256 hash in registry)
  - `owner_name`: `"Nguyễn Minh Anh"`
- **Vehicle 2 (Multi-Vehicle Isolation Test Target):**
  - `vehicle_id`: `"AVES-VN-2027-0002"`
  - `vin`: `"RLVAV2027HN000002"`
  - `model_name`: `"AVES Nova Pro"`
  - `vehicle_class`: `"ELECTRIC_MOTORCYCLE"` (> 4000W, up to 85 km/h)
  - `demo_pin`: `"202702"`
  - `owner_name`: `"Trần Quốc Bảo"`

### 3.2 REST Endpoints

| Method | Path | Auth | Request / Response Contract |
| :---: | :--- | :---: | :--- |
| `GET` | `/api/v1/health` | Public | `200 OK`: `{ status: "OK", vehicle_id, compliance_verified: bool, ai_status: "LIVE"\|"DEGRADED", uptime_sec }` |
| `POST` | `/api/v1/auth/login` | Public | Req: `{ vehicle_id, pin }` → `200`: `{ token, vehicle_id, vin, model_name, vehicle_class, owner_name, expires_at }` / `401` / `429` |
| `POST` | `/api/v1/auth/logout` | Bearer | Revokes active token → `200`: `{ status: "LOGGED_OUT" }` |
| `GET` | `/api/v1/auth/me` | Bearer | Returns authenticated vehicle profile & owner info |
| `GET` | `/api/v1/telemetry/raw` | Public (local) | Full telemetry JSON snapshot (used by `voltos_ai` and health probes) |
| `POST` | `/api/v1/internal/ai-update` | Internal (local) | Req: `{ dynamic_range_km, linear_range_km, wh_per_km, anomaly_score, bms_ai_status, inference_latency_ms, model_version }` → `200` |
| `POST` | `/api/v1/vehicle/command` | Bearer (scoped) | Req: `{ vehicle_id, command: "LOCK"\|"UNLOCK"\|"CLEAR_THEFT_ALARM"\|"SET_MODE"\|"OVERRIDE_SPEED_LIMIT", value? }`. Note: `LOCK` rejected with `409` if `speed > 0`; `OVERRIDE_SPEED_LIMIT` above legal class limit rejected with `403 { error: "LEGAL_LIMIT_VIOLATION" }`. |
| `POST` | `/api/v1/navigation/tbt` | Bearer (scoped) | Req: `{ vehicle_id, active: bool, destination, maneuver, distance_m, street_name, eta_min, remaining_km, in_lez_zone: bool, nearest_station, provider: "GOOGLE_MAPS"\|"VN_FALLBACK" }` → `200` |
| `GET` | `/api/v1/warranty` | Bearer (scoped) | Returns e-Warranty card (VIN, frame_no, motor_no, battery_serial, vehicle_warranty_until, battery_warranty_until, odo_km, maintenance_milestones[], service_history[], claims[]) |
| `POST` | `/api/v1/warranty/claim` | Bearer (scoped) | Req: `{ vehicle_id, category: "BATTERY"\|"MOTOR"\|"ELECTRONICS"\|"ROADSIDE_RESCUE", description }` → `201`: `{ claim_id, status: "SUBMITTED", created_at }` |
| `GET` | `/api/v1/privacy` | Bearer (scoped) | Returns PDPL 2025 privacy toggles `{ gps_history_enabled, cloud_telemetry_enabled, diagnostic_sharing_enabled, offline_ai_only: true }` |
| `PUT` | `/api/v1/privacy` | Bearer (scoped) | Updates privacy toggles (scoped to `vehicle_id`) → `200` |
| `POST` | `/api/v1/sim/control` | Public (demo) | Proxies/updates demo simulation controls directly when running standalone or forwards to simulator (`throttle_pct`, `brake_active`, `ride_mode`, `left_turn`, `right_turn`, `high_beam`, `kickstand_down`, `ambient_lux_pct`, `fault`: `"NONE"\|"OVERHEAT"\|"CELL_IMBALANCE"\|"OVERCURRENT"\|"THEFT_VIBRATION"`) |

### 3.3 WebSocket Streams (`:8080`)
- **`ws://localhost:8080/ws/cockpit`**: Local cockpit stream pushing full `TelemetrySnapshot` JSON at `10–20 Hz`.
- **`ws://localhost:8080/ws/mobile?token=<bearer_token>`**: Authenticated stream; rejects invalid/missing token with close code `4401`; streams `TelemetrySnapshot` + `ALERT` events strictly for the token's `vehicle_id`.

### 3.4 Canonical `TelemetrySnapshot` JSON Schema
```json
{
  "timestamp_ms": 1798600000000,
  "vehicle_id": "AVES-VN-2027-0001",
  "vin": "RLVAV2027HN000001",
  "model_name": "AVES Nova S1",
  "vehicle_class": "ELECTRIC_MOPED",
  "state": "DRIVING",
  "compliance": {
    "profile_sha256_valid": true,
    "legal_max_speed_kmh": 50,
    "legal_max_power_w": 4000,
    "qcvn_speed_bias_applied": true,
    "motion_locked": true
  },
  "vcu": {
    "actual_speed_kmh": 34.0,
    "display_speed_kmh": 36,
    "power_w": 1850,
    "ride_mode": "NORMAL",
    "throttle_pct": 52,
    "motor_temp_c": 41.2,
    "odometer_km": 1248.6,
    "trip_km": 14.3,
    "ambient_lux_pct": 25,
    "auto_night_mode": true,
    "indicators": {
      "left_turn": false,
      "right_turn": true,
      "high_beam": false,
      "ready": true,
      "kickstand_down": false,
      "brake_active": false,
      "charging": false
    }
  },
  "bms": {
    "soc_pct": 78.4,
    "soh_pct": 97.2,
    "pack_voltage_v": 61.8,
    "pack_current_a": 29.9,
    "pack_temp_c": 36.5,
    "cell_delta_mv": 28,
    "cycle_count": 42
  },
  "safety": {
    "critical_faults": [],
    "warnings": [],
    "theft_alarm": false,
    "locked": false
  },
  "ai": {
    "status": "LIVE",
    "fallback_active": false,
    "dynamic_range_km": 68.5,
    "linear_range_km": 78.4,
    "wh_per_km": 28.4,
    "anomaly_score": 0.04,
    "bms_ai_status": "NORMAL",
    "inference_latency_ms": 1.8
  },
  "navigation": {
    "active": true,
    "provider": "GOOGLE_MAPS",
    "destination": "Hồ Hoàn Kiếm, Hà Nội",
    "maneuver": "TURN_RIGHT",
    "distance_m": 180,
    "street_name": "Phố Huế",
    "eta_min": 12,
    "remaining_km": 4.2,
    "in_lez_zone": true,
    "nearest_station": "AVES Swap Station - Tràng Tiền (0.4 km)"
  },
  "paired_app_connected": true
}
```
