# VoltOS Second Brain — Master Index

> **Project:** VoltOS — Embedded Linux Smart Cockpit OS, Edge AI & Connected Companion Ecosystem for Electric Two-Wheelers (Vietnam Market / AVES R&D MVP)  
> **Repository Root:** `/home/antigravity/voltos-ev-cockpit`  
> **Created:** 2026-12-30  
> **Status:** Active Development

---

## Navigation Map

| # | Document | Purpose | Update Cadence |
| :-: | :--- | :--- | :--- |
| 00 | [`00_INDEX.md`](./00_INDEX.md) | Master index & source-of-truth navigation | On structural change |
| 01 | [`01_RULES_AND_STANDARDS.md`](./01_RULES_AND_STANDARDS.md) | Engineering rules, coding standards, architecture invariants, subagent ownership boundaries, Definition of Done | Frozen before coding; updated only on architectural decision |
| 02 | [`02_CONTEXT_AND_REQUIREMENTS.md`](./02_CONTEXT_AND_REQUIREMENTS.md) | Business & R&D context, Vietnam legal & QCVN compliance matrix (2024–2027), functional/non-functional requirements, MVP vs Roadmap | Updated on scope change |
| 03 | [`03_SYSTEM_ARCHITECTURE.md`](./03_SYSTEM_ARCHITECTURE.md) | High-level & module-level architecture, Mermaid system diagrams, Embedded Linux/Buildroot design, safety separation | Updated on architecture change |
| 04 | [`04_FLOWS_AND_PROTOCOLS.md`](./04_FLOWS_AND_PROTOCOLS.md) | All operational flow diagrams (Vehicle-ID Auth, CAN ingestion, Edge AI, Fault Override, Motion Lock, Google Maps TBT, Watchdog) + Exact CAN/REST/WebSocket schemas | **Single Source of Truth** for all subagents |
| 05 | [`05_IMPLEMENTATION_PLAN.md`](./05_IMPLEMENTATION_PLAN.md) | Phased execution plan, Subagent Roster, parallelization strategy, strict file-ownership matrix | Updated at each milestone |
| 06 | [`06_TEST_PLAN_AND_CASES.md`](./06_TEST_PLAN_AND_CASES.md) | Exhaustive, strict test case specification (`TC-*`) covering every module, edge case, legal constraint, and E2E flow | Updated if new edge cases discovered |
| 07 | [`07_PROGRESS_TRACKER.md`](./07_PROGRESS_TRACKER.md) | Live phase/task/subagent status ledger, decisions log, blockers | Updated continuously during build |
| 08 | [`08_TEST_EXECUTION_LOG.md`](./08_TEST_EXECUTION_LOG.md) | Self-checking verification loop log: every test run, PASS/FAIL summary, raw error logs, root cause, fix & re-test proof | Updated on every test iteration |

---

## Core Invariants (Read First!)

1. **Contract-First Engineering:** Every subagent MUST conform strictly to the CAN IDs, HTTP endpoints, WebSocket message types, and Vehicle-ID Auth payloads defined in [`04_FLOWS_AND_PROTOCOLS.md`](./04_FLOWS_AND_PROTOCOLS.md).
2. **Safety & Compliance by Design:** Speed display bias (`QCVN 14:2024`), vehicle class speed/power lock (`Luật TTATGTĐB 2024`), BMS thermal/voltage critical alerts (`QCVN 31:2026/BXD`), motion lock (`> 5 km/h`), and offline Edge AI (`Luật BVDLCN 2025`) are **non-negotiable** invariants verified by automated tests.
3. **Vehicle-ID Authentication:** Companion App users MUST authenticate with a **Vehicle ID (e.g., `AVES-VN-2027-0001`) + Pairing PIN** bound to that specific vehicle. Unauthenticated or mismatched-vehicle commands MUST be rejected (`401`/`403`).
4. **Zero Unverified Claims:** No module is marked `DONE` until its automated test suite AND end-to-end integration checks pass and are logged in [`08_TEST_EXECUTION_LOG.md`](./08_TEST_EXECUTION_LOG.md).
