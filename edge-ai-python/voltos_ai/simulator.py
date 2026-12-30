"""EV Physics Simulator, CAN Frame Generator, and Fault Injector HTTP Server.

Simulates an AVES Nova S1 electric moped (60V nominal, 2.4 kWh pack, <= 4000W,
<= 50 km/h per Vietnam Luat TTATGTDB 2024) transmitting 11-bit CAN frames at
20 Hz over Linux SocketCAN (vcan0) and/or SoftCAN UDP (:9555).

Exposes an HTTP Fault Injector & Control API on port 8090:
- GET  /health
- GET  /sim/state
- POST /sim/control
- POST /sim/fault
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import signal
import threading
import time
from dataclasses import asdict, dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional, Tuple

from voltos_ai.can_codec import (
    BMS_FAULT_CELL_IMBALANCE,
    BMS_FAULT_OVERCURRENT,
    BMS_FAULT_OVERHEAT,
    BMS_FAULT_UNDERVOLTAGE,
    BMS_FAULT_OVERVOLTAGE,
    BmsHealthFrame,
    BmsPackFrame,
    CanTransportSender,
    ControlsOdoFrame,
    DecodedCanFrame,
    RideMode,
    SecurityImuFrame,
    VcuMotorFrame,
)

logger = logging.getLogger(__name__)

VALID_FAULTS = frozenset(
    {"NONE", "OVERHEAT", "CELL_IMBALANCE", "OVERCURRENT", "THEFT_VIBRATION"}
)

# Mode physical profiles: (max_power_w, max_speed_kmh, regen_max_w)
MODE_PROFILES: Dict[RideMode, Tuple[float, float, float]] = {
    RideMode.ECO: (1800.0, 32.0, 850.0),
    RideMode.NORMAL: (3000.0, 44.0, 700.0),
    RideMode.SPORT: (4000.0, 50.0, 600.0),
}


@dataclass
class VehicleSimState:
    """Mutable physical state of the simulated EV scooter."""

    # VCU / Motor (0x101)
    speed_kmh: float = 0.0
    power_w: float = 0.0
    ride_mode: RideMode = RideMode.NORMAL
    throttle_pct: int = 0
    motor_temp_c: float = 34.0

    # Controls / ODO (0x102)
    left_turn: bool = False
    right_turn: bool = False
    high_beam: bool = False
    ready: bool = True
    kickstand_down: bool = False
    brake_active: bool = False
    charging: bool = False
    odometer_km: float = 1248.6
    trip_km: float = 14.3
    ambient_lux_pct: int = 65

    # BMS Pack (0x201)
    soc_pct: float = 82.0
    pack_voltage_v: float = 62.4
    pack_current_a: float = 0.0
    pack_temp_c: float = 33.5

    # BMS Health (0x202)
    soh_pct: float = 97.2
    cell_delta_mv: int = 24
    cycle_count: int = 42
    bms_hw_fault_mask: int = 0
    load_kg: int = 70

    # Security / IMU (0x301)
    imu_vibration_level: int = 2
    tilt_angle_deg: int = 0

    # Simulation & fault control metadata
    auto_drive: bool = False
    active_fault: str = "NONE"
    ambient_temp_c: float = 32.0
    sim_time_sec: float = 0.0

    def to_dict(self) -> Dict[str, Any]:
        raw = asdict(self)
        raw["ride_mode"] = self.ride_mode.name
        return raw


class EvPhysicsSimulator:
    """Deterministic EV powertrain, battery, thermal, and fault physics engine."""

    NOMINAL_CAPACITY_WH = 2400.0
    VEHICLE_DRY_MASS_KG = 95.0
    INTERNAL_RESISTANCE_OHM = 0.045

    def __init__(
        self,
        initial_state: Optional[VehicleSimState] = None,
        auto_drive: bool = False,
        on_immediate_publish: Optional[Any] = None,
    ) -> None:
        self._lock = threading.RLock()
        self._state = initial_state if initial_state is not None else VehicleSimState()
        self._state.auto_drive = auto_drive
        self._on_immediate_publish = on_immediate_publish

        # Optional per-fault override targets
        self._fault_temp_c: float = 62.0
        self._fault_cell_delta_mv: int = 360
        self._fault_current_a: float = 135.0
        self._fault_vibration: int = 85
        self._fault_tilt_deg: int = 24

    def get_state(self) -> VehicleSimState:
        """Return a thread-safe snapshot copy of the current vehicle state."""
        with self._lock:
            return VehicleSimState(**asdict(self._state))

    def get_state_dict(self) -> Dict[str, Any]:
        with self._lock:
            return self._state.to_dict()

    def _apply_hanoi_urban_cycle(self, st: VehicleSimState) -> None:
        """Deterministic 40-second Hanoi stop-and-go urban drive cycle."""
        phase = st.sim_time_sec % 40.0
        st.kickstand_down = False
        st.charging = False
        if phase < 12.0:
            # Smooth acceleration into Hoàn Kiếm boulevard traffic
            st.brake_active = False
            st.throttle_pct = int(min(68, 25 + phase * 3.8))
            st.left_turn = False
            st.right_turn = False
        elif phase < 22.0:
            # Steady urban cruise ~30-38 km/h
            st.brake_active = False
            st.throttle_pct = 48
            st.right_turn = phase > 19.0
        elif phase < 30.0:
            # Approach intersection: regen braking
            st.throttle_pct = 0
            st.brake_active = True
            st.right_turn = True
        elif phase < 35.0:
            # Red light stop
            st.throttle_pct = 0
            st.brake_active = True
            st.right_turn = False
        else:
            # Resume from stop
            st.brake_active = False
            st.throttle_pct = 35
            st.left_turn = True

    def step(self, dt_sec: float = 0.05) -> VehicleSimState:
        """Advance EV physical dynamics by dt_sec seconds."""
        if dt_sec <= 0.0:
            return self.get_state()

        with self._lock:
            st = self._state
            st.sim_time_sec += dt_sec

            if st.auto_drive:
                self._apply_hanoi_urban_cycle(st)

            max_power_w, max_speed_kmh, regen_max_w = MODE_PROFILES[st.ride_mode]
            total_mass_kg = self.VEHICLE_DRY_MASS_KG + max(0, st.load_kg)
            v_ms = max(0.0, st.speed_kmh / 3.6)

            # Ready interlock: kickstand or charging blocks propulsion
            st.ready = not (st.kickstand_down or st.charging or st.soc_pct <= 0.1)

            # Rolling resistance + aerodynamic drag (scooter CdA ~ 0.65)
            f_roll = 0.015 * total_mass_kg * 9.81 if v_ms > 0.05 else 0.0
            f_aero = 0.5 * 1.18 * 0.65 * (v_ms ** 2)
            f_resist = f_roll + f_aero

            if st.charging:
                st.speed_kmh = 0.0
                st.power_w = -650.0
                v_ms = 0.0
            elif not st.ready:
                # Coast / friction stop when kickstand is down
                st.power_w = 0.0
                decel = (f_resist + 120.0) / total_mass_kg if v_ms > 0.0 else 0.0
                v_ms = max(0.0, v_ms - decel * dt_sec)
                st.speed_kmh = v_ms * 3.6
            elif st.brake_active:
                if st.speed_kmh > 1.0:
                    # Regenerative + mechanical braking
                    regen_w = min(regen_max_w, st.speed_kmh * 22.0)
                    st.power_w = -regen_w
                    f_brake = 520.0 + regen_w / max(v_ms, 1.5)
                    decel = (f_brake + f_resist) / total_mass_kg
                    v_ms = max(0.0, v_ms - decel * dt_sec)
                    st.speed_kmh = v_ms * 3.6
                else:
                    st.speed_kmh = 0.0
                    st.power_w = 0.0
            elif st.throttle_pct > 0:
                throttle_frac = max(0.0, min(1.0, st.throttle_pct / 100.0))
                # Soft speed governor near mode ceiling
                speed_ratio = st.speed_kmh / max(max_speed_kmh, 1.0)
                governor = max(0.0, min(1.0, (1.03 - speed_ratio) / 0.12)) if speed_ratio > 0.91 else 1.0
                target_power = throttle_frac * max_power_w * governor
                # Smooth inverter power ramp
                st.power_w = st.power_w + (target_power - st.power_w) * min(1.0, dt_sec * 8.0)
                traction_force = st.power_w / max(v_ms, 2.2)
                accel = (traction_force - f_resist) / total_mass_kg
                v_ms = max(0.0, min(max_speed_kmh / 3.6, v_ms + accel * dt_sec))
                st.speed_kmh = v_ms * 3.6
            else:
                # Coasting: mild regenerative braking above 4 km/h
                if st.speed_kmh > 4.0:
                    regen_w = min(280.0, st.speed_kmh * 5.5)
                    st.power_w = -regen_w
                    f_regen = regen_w / max(v_ms, 2.0)
                    decel = (f_regen + f_resist) / total_mass_kg
                    v_ms = max(0.0, v_ms - decel * dt_sec)
                    st.speed_kmh = v_ms * 3.6
                else:
                    st.power_w = 0.0
                    decel = (f_resist + 30.0) / total_mass_kg if v_ms > 0.0 else 0.0
                    v_ms = max(0.0, v_ms - decel * dt_sec)
                    st.speed_kmh = v_ms * 3.6

            # Accumulate odometer and trip distance
            delta_km = (st.speed_kmh * dt_sec) / 3600.0
            st.odometer_km += delta_km
            st.trip_km += delta_km

            # Battery OCV & current model
            ocv = 48.0 + 0.175 * st.soc_pct  # 48.0V (0%) -> 65.5V (100%)
            if st.active_fault == "OVERCURRENT":
                st.pack_current_a = self._fault_current_a
            else:
                st.pack_current_a = st.power_w / max(ocv, 44.0)

            st.pack_voltage_v = max(
                40.0,
                min(68.0, ocv - st.pack_current_a * self.INTERNAL_RESISTANCE_OHM),
            )

            # SOC integration with Peukert-like high-current penalty
            usable_wh = self.NOMINAL_CAPACITY_WH * (st.soh_pct / 100.0)
            if st.power_w >= 0.0:
                peukert_factor = 1.0 + 0.0025 * max(0.0, st.pack_current_a - 20.0)
                delta_wh = (st.power_w * dt_sec / 3600.0) * peukert_factor / 0.90
                st.soc_pct = max(0.0, st.soc_pct - (delta_wh / usable_wh) * 100.0)
            else:
                # Regen or charging restores SOC at 80% round-trip efficiency
                regen_wh = (-st.power_w * dt_sec / 3600.0) * 0.80
                st.soc_pct = min(100.0, st.soc_pct + (regen_wh / usable_wh) * 100.0)

            # Thermal model (pack + motor)
            if st.active_fault == "OVERHEAT":
                st.pack_temp_c = self._fault_temp_c
            else:
                target_pack_temp = st.ambient_temp_c + 0.0045 * (st.pack_current_a ** 2)
                st.pack_temp_c += (target_pack_temp - st.pack_temp_c) * min(1.0, dt_sec * 0.15)

            target_motor_temp = st.ambient_temp_c + 0.014 * abs(st.power_w)
            st.motor_temp_c += (target_motor_temp - st.motor_temp_c) * min(1.0, dt_sec * 0.25)

            # Cell delta mV
            if st.active_fault == "CELL_IMBALANCE":
                st.cell_delta_mv = self._fault_cell_delta_mv
            else:
                nominal_delta = 20.0 + 0.18 * abs(st.pack_current_a) + (100.0 - st.soh_pct) * 2.0
                st.cell_delta_mv = int(round(nominal_delta))

            # Security IMU
            if st.active_fault == "THEFT_VIBRATION":
                st.imu_vibration_level = self._fault_vibration
                st.tilt_angle_deg = self._fault_tilt_deg
            else:
                st.imu_vibration_level = 6 if st.speed_kmh > 1.0 else 1
                st.tilt_angle_deg = 2 if st.kickstand_down else 0

            # Compute BMS hardware fault mask per QCVN 31:2026/BXD
            hw_mask = 0
            if st.pack_temp_c >= 55.0:
                hw_mask |= BMS_FAULT_OVERHEAT
            if st.cell_delta_mv >= 300:
                hw_mask |= BMS_FAULT_CELL_IMBALANCE
            if st.pack_current_a > 120.0:
                hw_mask |= BMS_FAULT_OVERCURRENT
            if st.pack_voltage_v < 42.0:
                hw_mask |= BMS_FAULT_UNDERVOLTAGE
            if st.pack_voltage_v > 67.2:
                hw_mask |= BMS_FAULT_OVERVOLTAGE
            st.bms_hw_fault_mask = hw_mask

            return VehicleSimState(**asdict(st))

    def build_all_frames(self) -> List[DecodedCanFrame]:
        """Build all 5 VoltOS CAN frames from the current state."""
        with self._lock:
            st = self._state
            return [
                VcuMotorFrame(
                    speed_kmh=st.speed_kmh,
                    power_w=int(round(st.power_w)),
                    ride_mode=st.ride_mode,
                    throttle_pct=st.throttle_pct,
                    motor_temp_c=st.motor_temp_c,
                ),
                ControlsOdoFrame(
                    left_turn=st.left_turn,
                    right_turn=st.right_turn,
                    high_beam=st.high_beam,
                    ready=st.ready,
                    kickstand_down=st.kickstand_down,
                    brake_active=st.brake_active,
                    charging=st.charging,
                    odometer_km=st.odometer_km,
                    trip_km=st.trip_km,
                    ambient_lux_pct=st.ambient_lux_pct,
                ),
                BmsPackFrame(
                    soc_pct=st.soc_pct,
                    pack_voltage_v=st.pack_voltage_v,
                    pack_current_a=st.pack_current_a,
                    pack_temp_c=st.pack_temp_c,
                ),
                BmsHealthFrame(
                    soh_pct=st.soh_pct,
                    cell_delta_mv=st.cell_delta_mv,
                    cycle_count=st.cycle_count,
                    bms_hw_fault_mask=st.bms_hw_fault_mask,
                    load_kg=st.load_kg,
                ),
                SecurityImuFrame(
                    imu_vibration_level=st.imu_vibration_level,
                    tilt_angle_deg=st.tilt_angle_deg,
                ),
            ]

    def build_scheduled_frames(self, tick_index: int) -> List[DecodedCanFrame]:
        """Build frames matching protocol rates at 20 Hz tick cadence.

        - 0x101: every tick (20 Hz)
        - 0x102, 0x201: every 2 ticks (10 Hz)
        - 0x301: every 4 ticks (5 Hz)
        - 0x202: every 10 ticks (2 Hz)
        """
        all_frames = self.build_all_frames()
        selected: List[DecodedCanFrame] = [all_frames[0]]
        if tick_index % 2 == 0:
            selected.append(all_frames[1])
            selected.append(all_frames[2])
        if tick_index % 4 == 0:
            selected.append(all_frames[4])
        if tick_index % 10 == 0:
            selected.append(all_frames[3])
        return selected

    def apply_fault(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Inject or clear a simulated BMS / Security fault."""
        fault_name = str(payload.get("fault", "NONE")).strip().upper()
        if fault_name not in VALID_FAULTS:
            raise ValueError(
                f"Invalid fault '{fault_name}'. Must be one of {sorted(VALID_FAULTS)}"
            )

        with self._lock:
            st = self._state
            st.active_fault = fault_name

            if fault_name == "OVERHEAT":
                self._fault_temp_c = float(payload.get("pack_temp_c", 62.0))
                st.pack_temp_c = self._fault_temp_c
                st.bms_hw_fault_mask |= BMS_FAULT_OVERHEAT
            elif fault_name == "CELL_IMBALANCE":
                self._fault_cell_delta_mv = int(payload.get("cell_delta_mv", 360))
                st.cell_delta_mv = self._fault_cell_delta_mv
                st.bms_hw_fault_mask |= BMS_FAULT_CELL_IMBALANCE
            elif fault_name == "OVERCURRENT":
                self._fault_current_a = float(payload.get("pack_current_a", 135.0))
                st.pack_current_a = self._fault_current_a
                st.bms_hw_fault_mask |= BMS_FAULT_OVERCURRENT
            elif fault_name == "THEFT_VIBRATION":
                self._fault_vibration = int(payload.get("imu_vibration_level", 85))
                self._fault_tilt_deg = int(payload.get("tilt_angle_deg", 24))
                st.imu_vibration_level = self._fault_vibration
                st.tilt_angle_deg = self._fault_tilt_deg
            else:
                # NONE: restore safe nominal baselines
                st.pack_temp_c = min(st.pack_temp_c, 36.0)
                st.cell_delta_mv = 24
                st.pack_current_a = st.power_w / max(st.pack_voltage_v, 48.0)
                st.imu_vibration_level = 1
                st.tilt_angle_deg = 0
                st.bms_hw_fault_mask = 0

            snapshot = st.to_dict()

        if self._on_immediate_publish is not None:
            self._on_immediate_publish()
        return snapshot

    def apply_control(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Update live simulator controls (manual throttle, brake, ride_mode, lights, fault)."""
        with self._lock:
            st = self._state

            if "auto_drive" in payload:
                st.auto_drive = bool(payload["auto_drive"])
            elif any(k in payload for k in ("throttle_pct", "brake_active")):
                # Explicit manual driving input disables autopilot
                st.auto_drive = False

            if "throttle_pct" in payload:
                st.throttle_pct = max(0, min(100, int(payload["throttle_pct"])))
            if "brake_active" in payload:
                st.brake_active = bool(payload["brake_active"])
            if "ride_mode" in payload:
                st.ride_mode = RideMode.from_value(payload["ride_mode"])
            if "left_turn" in payload:
                st.left_turn = bool(payload["left_turn"])
            if "right_turn" in payload:
                st.right_turn = bool(payload["right_turn"])
            if "high_beam" in payload:
                st.high_beam = bool(payload["high_beam"])
            if "kickstand_down" in payload:
                st.kickstand_down = bool(payload["kickstand_down"])
            if "charging" in payload:
                st.charging = bool(payload["charging"])
            if "ambient_lux_pct" in payload:
                st.ambient_lux_pct = max(0, min(100, int(payload["ambient_lux_pct"])))
            if "load_kg" in payload:
                st.load_kg = max(30, min(200, int(payload["load_kg"])))
            if "soc_pct" in payload:
                st.soc_pct = max(0.0, min(100.0, float(payload["soc_pct"])))
            if "speed_kmh" in payload:
                st.speed_kmh = max(0.0, min(60.0, float(payload["speed_kmh"])))

        if "fault" in payload:
            return self.apply_fault(payload)

        if self._on_immediate_publish is not None:
            self._on_immediate_publish()
        return self.get_state_dict()


def _make_handler(simulator: EvPhysicsSimulator) -> type[BaseHTTPRequestHandler]:
    class SimControlHandler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            logger.debug("SimHTTP %s - %s", self.address_string(), format % args)

        def _send_json(self, status: int, body: Dict[str, Any]) -> None:
            raw = json.dumps(body).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.end_headers()
            self.wfile.write(raw)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send_json(
                    HTTPStatus.OK,
                    {"status": "OK", "service": "voltos_sim"},
                )
            elif self.path == "/sim/state":
                self._send_json(HTTPStatus.OK, simulator.get_state_dict())
            else:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "NOT_FOUND"})

        def do_POST(self) -> None:  # noqa: N802
            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length) if content_length > 0 else b"{}"
            try:
                payload = json.loads(raw_body.decode("utf-8"))
                if not isinstance(payload, dict):
                    raise ValueError("JSON body must be an object")
            except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "INVALID_JSON", "detail": str(exc)},
                )
                return

            try:
                if self.path == "/sim/control":
                    state = simulator.apply_control(payload)
                    self._send_json(HTTPStatus.OK, {"status": "APPLIED", "state": state})
                elif self.path == "/sim/fault":
                    state = simulator.apply_fault(payload)
                    self._send_json(HTTPStatus.OK, {"status": "APPLIED", "state": state})
                else:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": "NOT_FOUND"})
            except ValueError as exc:
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "INVALID_PARAMETER", "detail": str(exc)},
                )

    return SimControlHandler


class SimulatorRunner:
    """Runs the 20Hz EV Physics CAN loop alongside the Fault Injector HTTP server."""

    def __init__(
        self,
        udp_host: str = "127.0.0.1",
        udp_port: int = 9555,
        can_interface: Optional[str] = "vcan0",
        http_host: str = "0.0.0.0",
        http_port: int = 8090,
        hz: float = 20.0,
        auto_drive: bool = True,
    ) -> None:
        self.hz = hz
        self.dt_sec = 1.0 / hz
        self._stop_event = threading.Event()
        self.transport = CanTransportSender(
            udp_host=udp_host,
            udp_port=udp_port,
            can_interface=can_interface,
        )
        self.simulator = EvPhysicsSimulator(
            auto_drive=auto_drive,
            on_immediate_publish=self.publish_all_now,
        )
        handler_cls = _make_handler(self.simulator)
        self.httpd = ThreadingHTTPServer((http_host, http_port), handler_cls)
        self.http_port = self.httpd.server_address[1]
        self._http_thread: Optional[threading.Thread] = None
        self._sim_thread: Optional[threading.Thread] = None
        self._tick = 0

    def publish_all_now(self) -> None:
        """Immediately transmit all 5 CAN frames (e.g., right after fault injection)."""
        for frame in self.simulator.build_all_frames():
            self.transport.send_frame(frame)

    def _sim_loop(self) -> None:
        next_deadline = time.perf_counter()
        while not self._stop_event.is_set():
            self.simulator.step(self.dt_sec)
            frames = self.simulator.build_scheduled_frames(self._tick)
            for frame in frames:
                self.transport.send_frame(frame)
            self._tick += 1
            next_deadline += self.dt_sec
            sleep_for = next_deadline - time.perf_counter()
            if sleep_for > 0:
                self._stop_event.wait(sleep_for)
            else:
                next_deadline = time.perf_counter()

    def start(self) -> None:
        """Start HTTP server and 20Hz CAN simulation threads."""
        self._http_thread = threading.Thread(
            target=self.httpd.serve_forever,
            kwargs={"poll_interval": 0.2},
            name="voltos-sim-http",
            daemon=True,
        )
        self._sim_thread = threading.Thread(
            target=self._sim_loop,
            name="voltos-sim-physics",
            daemon=True,
        )
        self._http_thread.start()
        self._sim_thread.start()
        logger.info(
            "VoltOS EV Simulator started: HTTP :%d | CAN UDP %s:%d | SocketCAN=%s | %.1f Hz",
            self.http_port,
            self.transport.udp_host,
            self.transport.udp_port,
            self.transport.socketcan_active,
            self.hz,
        )

    def stop(self) -> None:
        """Gracefully shut down simulation loop, HTTP server, and CAN sockets."""
        self._stop_event.set()
        self.httpd.shutdown()
        self.httpd.server_close()
        if self._sim_thread is not None:
            self._sim_thread.join(timeout=2.0)
        if self._http_thread is not None:
            self._http_thread.join(timeout=2.0)
        self.transport.close()
        logger.info("VoltOS EV Simulator stopped cleanly.")

    def run_forever(self) -> None:
        """Run until SIGINT or SIGTERM is received."""
        self.start()
        try:
            while not self._stop_event.is_set():
                time.sleep(0.25)
        finally:
            self.stop()


def main() -> None:
    parser = argparse.ArgumentParser(description="VoltOS EV Physics CAN Simulator & Fault Injector")
    parser.add_argument(
        "--udp-host",
        default=os.environ.get("VOLTOS_CAN_UDP_HOST", "127.0.0.1"),
        help="SoftCAN UDP target host (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--udp-port",
        type=int,
        default=int(os.environ.get("VOLTOS_CAN_UDP_PORT", "9555")),
        help="SoftCAN UDP target port (default: 9555)",
    )
    parser.add_argument(
        "--can-iface",
        default=os.environ.get("VOLTOS_CAN_IFACE", "vcan0"),
        help="SocketCAN interface name (default: vcan0)",
    )
    parser.add_argument(
        "--http-host",
        default=os.environ.get("VOLTOS_SIM_HOST", "0.0.0.0"),
        help="Fault Injector HTTP bind host (default: 0.0.0.0)",
    )
    parser.add_argument(
        "--http-port",
        type=int,
        default=int(os.environ.get("VOLTOS_SIM_PORT", "8090")),
        help="Fault Injector HTTP bind port (default: 8090)",
    )
    parser.add_argument(
        "--hz",
        type=float,
        default=20.0,
        help="CAN base publish frequency in Hz (default: 20.0)",
    )
    parser.add_argument(
        "--manual",
        action="store_true",
        help="Start in manual mode instead of Hanoi urban auto-drive cycle",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    )

    runner = SimulatorRunner(
        udp_host=args.udp_host,
        udp_port=args.udp_port,
        can_interface=args.can_iface,
        http_host=args.http_host,
        http_port=args.http_port,
        hz=args.hz,
        auto_drive=not args.manual,
    )

    def _handle_signal(signum: int, _frame: Any) -> None:
        logger.info("Received signal %d; shutting down simulator...", signum)
        runner._stop_event.set()

    signal.signal(signal.SIGINT, _handle_signal)
    signal.signal(signal.SIGTERM, _handle_signal)
    runner.run_forever()


if __name__ == "__main__":
    main()
