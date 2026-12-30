# VoltOS — Phased Implementation Plan & Subagent Roster

---

## 1. Execution Strategy

To maximize both **development velocity** and **code quality**, work is split into **4 zero-overlap subagent tracks** synchronized strictly against the Second Brain (`brain/01_RULES_AND_STANDARDS.md` & `brain/04_FLOWS_AND_PROTOCOLS.md`), followed by Coordinator-led integration and an automated **Self-Checking Verification Loop**.

---

## 2. Subagent Roster & Ownership Matrix

| Subagent Name | Role | Owned Directories | Key Deliverables |
| :--- | :--- | :--- | :--- |
| **`cpp-core-engineer`** | C++ Embedded & Linux Core Engineer | `core-cpp/`, `config/`, `linux-embedded/` | C++17 `voltos_core` daemon (SocketCAN + SoftCAN, QCVN 14/31 compliance, Vehicle-ID HMAC auth & lockout, Watchdog, REST+WS server), signed `config/` files, Buildroot & `systemd` artifacts, CMake + CTest unit suite (`>= 20` assertions). |
| **`edge-ai-engineer`** | Edge AI & EV Simulation Engineer | `edge-ai-python/` | Python venv setup, EV Physics CAN Simulator + Fault Injector, synthetic Vietnam urban dataset generator, trained & exported `range_estimator.onnx` & `bms_anomaly.onnx` (`<5MB`, `<10ms`), ONNX inference + heartbeat daemon, real benchmark report, `pytest` suite (`>= 18` tests). |
| **`cockpit-kiosk-engineer`** | Automotive HMI Web Kiosk Engineer | `cockpit-kiosk/` | React + Vite + TS automotive Digital Cockpit (`1024×600` responsive): Auto Day/Night Mode, ECO/NORMAL/SPORT dynamic themes, SVG Power/Regen arc gauge, tabular speedo, ISO 2575 tell-tales, AI Range & BMS Health panel, Motion Lock (`>5 km/h`), Critical Fault Overlay, Turn-by-Turn + Hanoi LEZ card, Demo Control Deck, `vitest` suite (`>= 14` tests). |
| **`mobile-app-engineer`** | React Native Companion App Engineer | `mobile-app/` | React Native (Expo + TS) app: Vehicle-ID + PIN Login screen (bound to specific vehicle), 4 tabs (Vehicle Status/Smart Key, Google Maps + MapProviderAdapter Turn-by-Turn Streamer, e-Warranty & Service, Vehicle Profile & PDPL 2025 Privacy), strict TypeScript + `jest`/`vitest` test suite (`>= 14` tests). |

---

## 3. Phased Build Schedule

1. **Phase 1 — Second Brain & Contracts (Coordinator):** Create `brain/00..08` with all architecture diagrams, flow diagrams, exact CAN/REST/WS schemas, and strict test cases.
2. **Phase 2 — Parallel Module Construction (4 Subagents simultaneously):**
   - Launch all 4 subagents concurrently with zero file overlap.
   - Each subagent writes code AND its module-level automated tests, runs them locally, and reports results back to Coordinator.
   - Update `brain/07_PROGRESS_TRACKER.md` as each subagent reports.
3. **Phase 3 — Integration & Packaging Infrastructure (Coordinator):**
   - Write `docker-compose.yml`, `scripts/run_dev.sh`, `scripts/run_all_tests.sh`, `scripts/e2e_integration_test.py`.
   - Verify cross-module interoperability (C++ Core + Python Simulator + Python Edge AI + Web Kiosk + Mobile App).
4. **Phase 4 — Strict Verification & Self-Check Loop (Coordinator):**
   - Execute EVERY test suite (`TC-AUTH-*`, `TC-CAN-*`, `TC-QCVN-*`, `TC-WD-*`, `TC-AI-*`, `TC-KIOSK-*`, `TC-APP-*`, `TC-LINUX-*`, `TC-E2E-*`).
   - Log EVERY run, pass/fail table, raw error trace, root cause, and fix in `brain/08_TEST_EXECUTION_LOG.md`.
   - Repeat loop until **0 errors, 0 failures, 100% PASS**.
5. **Phase 5 — Final Docs & Deliverable Archive (Coordinator):**
   - Write polished root `README.md` (with real benchmark numbers, legal compliance matrix, roadmap, quickstart).
   - Generate clean deliverable archive (`voltos-ev-cockpit.tar.gz` / `.zip` excluding `node_modules`/`.venv` bloat) ready to push straight to GitHub.
