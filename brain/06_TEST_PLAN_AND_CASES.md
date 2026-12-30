# VoltOS — Strict Verification & Test Case Specification

> Every test case below MUST be automated, executed, and logged in [`08_TEST_EXECUTION_LOG.md`](./08_TEST_EXECUTION_LOG.md).  
> **Pass Criteria:** 100% PASS across all 9 test categories. Any FAIL triggers the fix-and-retest loop.

---

## Category 1: Vehicle-ID Authentication & Access Control (`TC-AUTH`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-AUTH-01` | Valid login with `AVES-VN-2027-0001` + PIN `202701` | `200 OK`, returns valid HMAC token, matching `vehicle_id`, `vin`, `owner_name`. |
| `TC-AUTH-02` | Invalid PIN for existing Vehicle ID | `401 Unauthorized`, `attempts_remaining` decremented. |
| `TC-AUTH-03` | Non-existent Vehicle ID (`AVES-FAKE-9999`) | `401 Unauthorized` (`INVALID_CREDENTIALS`). |
| `TC-AUTH-04` | Brute-force lockout (5 consecutive wrong PINs) | 5th/6th attempt returns `429 Too Many Requests` (`ACCOUNT_LOCKED`) with `retry_after_sec > 0`. |
| `TC-AUTH-05` | Cross-vehicle access attempt (token of `0001` calls command/TBT for `0002`) | `403 Forbidden` (`VEHICLE_SCOPE_MISMATCH`). |
| `TC-AUTH-06` | Tampered HMAC token signature or missing `Authorization` header | `401 Unauthorized`. |
| `TC-AUTH-07` | Logout revokes token immediately | Subsequent `/api/v1/auth/me` with revoked token returns `401 Unauthorized`. |
| `TC-AUTH-08` | Mobile WebSocket connection without token / invalid token | Connection rejected (`401` / close code `4401`). |

---

## Category 2: CAN Bus Protocol & Codec Integrity (`TC-CAN`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-CAN-01` | Encode/Decode CAN `0x101` (speed, negative regen power, ride mode, throttle, motor temp) | Exact round-trip fidelity within `0.1` unit across C++ and Python codecs. |
| `TC-CAN-02` | Encode/Decode CAN `0x102` (indicator bitmask, ODO, Trip, ambient lux) | All 7 indicator bits, 32-bit ODO, 16-bit Trip, lux decode accurately. |
| `TC-CAN-03` | Encode/Decode CAN `0x201` (SOC, pack voltage, signed current, signed temp) | Negative charging/regen current & negative/high temperatures preserved accurately. |
| `TC-CAN-04` | Encode/Decode CAN `0x202` (SOH, cell delta mV, cycles, hw fault mask, load) | Exact values decoded without overflow. |
| `TC-CAN-05` | Encode/Decode CAN `0x301` (IMU vibration & tilt angle) | Vibration >= 70 while `locked == true` raises `theft_alarm = true`. |
| `TC-CAN-06` | Malformed / unknown CAN ID or invalid DLC (`dlc != 8`) | Safely ignored without crash or state corruption. |

---

## Category 3: Vietnam Legal & QCVN Compliance Guards (`TC-QCVN`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-QCVN-01` | Signed `vehicle_profile.json` SHA-256 verification (valid vs tampered) | Valid hash → `profile_sha256_valid == true`; tampered file → `false` + warning flag. |
| `TC-QCVN-02` | Speedometer positive bias (`QCVN 14:2024`) across speeds `0, 10, 34, 50 km/h` | `v_disp == 0` when `v_act == 0`; otherwise `v_act <= v_disp <= 1.1*v_act + 4`. |
| `TC-QCVN-03` | Electric Moped class ceiling enforcement (`Luật 2024`: ≤ 4000W, ≤ 50 km/h) | Runtime speed/power clamped to legal ceiling; `OVERRIDE_SPEED_LIMIT` command > 50 km/h returns `403 LEGAL_LIMIT_VIOLATION`. |
| `TC-QCVN-04` | BMS Overheat (`pack_temp >= 55.0°C`) per `QCVN 31:2026/BXD` | Immediately triggers `critical_faults` containing `"BMS_OVERHEAT"` and `state = "CRITICAL_FAULT"`. |
| `TC-QCVN-05` | BMS Cell Imbalance (`cell_delta_mv >= 300`) & Overcurrent (`> 120A`) & Under/Over-voltage | Each triggers corresponding critical fault code deterministically. |
| `TC-QCVN-06` | Motion Lock enforcement (`Nghị định 168/2024`) | `speed > 5.0` → `motion_locked == true`; `speed <= 5.0` → `motion_locked == false`; remote `LOCK` rejected (`409`) while moving. |

---

## Category 4: Watchdog & Fail-Safe Recovery (`TC-WD`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-WD-01` | Active AI heartbeats within `< 3000 ms` | `ai.status == "LIVE"`, `fallback_active == false`. |
| `TC-WD-02` | AI process stops sending heartbeats for `> 3000 ms` | Watchdog transitions to `ai.status == "DEGRADED"`, `fallback_active == true`, deterministic linear range populated; speedometer/BMS unaffected. |
| `TC-WD-03` | AI process resumes sending heartbeats | Watchdog automatically restores `ai.status == "LIVE"`, `fallback_active == false`. |

---

## Category 5: Edge AI ONNX Models & Simulator (`TC-AI`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-AI-01` | Both `range_estimator.onnx` and `bms_anomaly.onnx` exist and load via `onnxruntime` | Valid ONNX graphs, combined disk size `< 5.0 MB`. |
| `TC-AI-02` | Smart Range Estimator accuracy & physical monotonicity | Test MAE `< 5.0 km`; higher SOC predicts longer range; `SPORT` mode / aggressive throttle predicts shorter range than `ECO`. |
| `TC-AI-03` | BMS Anomaly Detector sensitivity & specificity | Normal telemetry → `anomaly_score < 0.35` (`NORMAL`); injected overheat / cell imbalance / overcurrent → `anomaly_score >= 0.70` (`ANOMALY`), F1 score `>= 0.90` on held-out set. |
| `TC-AI-04` | Inference latency benchmark on CPU | p95 inference latency `< 10.0 ms` per sample (measured over 200+ runs, logged in `benchmark_report.json`). |
| `TC-AI-05` | EV Physics Simulator drive dynamics & Fault Injection | Throttle increases speed & drains SOC; brake activates negative regen power; Fault Injector toggles `OVERHEAT`/`CELL_IMBALANCE`/`THEFT_VIBRATION` cleanly. |

---

## Category 6: Smart Cockpit Web Kiosk (`TC-KIOSK`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-KIOSK-01` | TypeScript strict typecheck & Vite production build | `tsc --noEmit` and `npm run build` succeed with 0 errors. |
| `TC-KIOSK-02` | Automotive Day/Night Mode switching | Renders OLED dark theme in Night Mode (`ambient_lux < 35`) and High-Contrast light theme in Daylight Mode. |
| `TC-KIOSK-03` | Drive Mode visual theming (`ECO`, `NORMAL`, `SPORT`) | Correctly updates mode badge and accent theme attribute. |
| `TC-KIOSK-04` | Motion Lock enforcement in UI (`speed > 5 km/h`) | Settings panel is locked/disabled while riding and unlocked when stopped (`speed <= 5`). |
| `TC-KIOSK-05` | Critical Fault Overlay priority | When `critical_faults` is non-empty, renders high-priority red overlay displaying fault reason above normal dashboard. |
| `TC-KIOSK-06` | Turn-by-Turn Navigation Card + Hanoi LEZ Badge | Renders maneuver arrow, distance, street name, and LEZ Green Zone badge when `navigation.active == true`. |
| `TC-KIOSK-07` | Watchdog AI Fallback indicator | Displays `AI DEGRADED (Fallback)` amber badge when `ai.status == "DEGRADED"` while keeping speed/SOC live. |

---

## Category 7: React Native Companion App (`TC-APP`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-APP-01` | TypeScript strict check (`tsc --noEmit`) | 0 errors across all screens, navigation, hooks, and services. |
| `TC-APP-02` | Vehicle-ID + PIN Login flow & validation | Rejects empty/malformed Vehicle ID; authenticates against API client; persists session & supports logout. |
| `TC-APP-03` | MapProviderAdapter (Google Maps + VN Hanoi Fallback) | Uses Google Directions endpoint when API key present; falls back cleanly to Hanoi LEZ + AVES Swap Station routes when key absent; produces valid TBT payload. |
| `TC-APP-04` | e-Warranty & Maintenance Milestone logic | Accurately calculates remaining warranty days, next ODO maintenance milestone (`1,000 / 5,000 / 10,000 km`), and submits warranty/rescue claims. |
| `TC-APP-05` | PDPL 2025 Privacy controls & Vehicle Commands | Syncs privacy consent toggles and lock/unlock commands scoped to authenticated `vehicle_id`. |

---

## Category 8: Embedded Linux & Deployment Artifacts (`TC-LINUX`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-LINUX-01` | Shell scripts (`setup-vcan.sh`, `launch-kiosk.sh`, `run_dev.sh`) syntax validation | `bash -n` passes with 0 errors. |
| `TC-LINUX-02` | `systemd` service files & Buildroot external tree structure check | Required `WatchdogSec`, `Restart=`, `external.desc`, `Config.in`, `external.mk`, `defconfig` present and valid. |
| `TC-LINUX-03` | `docker-compose.yml` validity | Valid YAML referencing real Dockerfiles & ports matching protocol contract. |

---

## Category 9: Live End-to-End Integration (`TC-E2E`)

| ID | Test Case | Expected Strict Behavior |
| :--- | :--- | :--- |
| `TC-E2E-01` | Full live stack startup (`voltos_core` + `simulator` + `inference_daemon`) | All 3 processes start cleanly; `/api/v1/health` reports `OK`, `compliance_verified: true`, `ai_status: "LIVE"`. |
| `TC-E2E-02` | End-to-end CAN → C++ → AI → WebSocket Cockpit pipeline | Simulator sends CAN frames → C++ decodes with QCVN bias → AI predicts ONNX range/anomaly → Cockpit WS receives live JSON with `ai.status == "LIVE"`. |
| `TC-E2E-03` | End-to-end Vehicle-ID Auth → TBT Navigation → Cockpit WS | App logs in as `AVES-VN-2027-0001`, sends Google Maps TBT packet → Cockpit WS immediately reflects `navigation.active == true` & `in_lez_zone == true`; cross-vehicle token (`0002`) rejected with `403`. |
| `TC-E2E-04` | End-to-end Fault Injection → Critical Alert on Cockpit & Mobile WS | Fault Injector triggers `OVERHEAT` (62°C) → Cockpit & Mobile WS receive `BMS_OVERHEAT` & `CRITICAL_FAULT` within `< 500 ms`. |
| `TC-E2E-05` | End-to-end Watchdog Kill & Recovery | Kill `inference_daemon` → wait 3.5s → `/api/v1/health` transitions to `ai_status: "DEGRADED"` with fallback active → restart `inference_daemon` → recovers to `ai_status: "LIVE"`. |
| `TC-E2E-06` | End-to-end Warranty Claim & PDPL Privacy persistence | Authenticated app fetches e-Warranty, submits claim (`201`), updates privacy consent (`200`), reads back persisted values. |
