"""Exact Linux 16-byte SocketCAN / SoftCAN binary codec for VoltOS.

Implements the canonical CAN protocol specified in brain/04_FLOWS_AND_PROTOCOLS.md:
- 0x101: VCU / Motor (20 Hz)
- 0x102: Controls / ODO (10 Hz)
- 0x201: BMS Pack (10 Hz)
- 0x202: BMS Health (2 Hz)
- 0x301: Security / IMU (5 Hz)

All multi-byte fields are little-endian packed inside an 8-byte payload wrapped
in Linux `struct can_frame` (16 bytes: uint32 can_id, uint8 can_dlc, 3 pad, 8 data).
"""

from __future__ import annotations

import logging
import socket
import struct
from dataclasses import dataclass
from enum import IntEnum
from typing import Optional, Tuple, Union

logger = logging.getLogger(__name__)

# Linux struct can_frame layout (16 bytes, host/little-endian):
#   uint32_t can_id;
#   uint8_t  can_dlc;
#   uint8_t  __pad;
#   uint8_t  __res0;
#   uint8_t  __res1;
#   uint8_t  data[8];
CAN_FRAME_FMT = "<IB3x8s"
CAN_FRAME_SIZE = struct.calcsize(CAN_FRAME_FMT)  # 16 bytes
CAN_DATA_LEN = 8

CAN_ID_VCU_MOTOR = 0x101
CAN_ID_CONTROLS_ODO = 0x102
CAN_ID_BMS_PACK = 0x201
CAN_ID_BMS_HEALTH = 0x202
CAN_ID_SECURITY_IMU = 0x301

KNOWN_CAN_IDS = frozenset(
    {
        CAN_ID_VCU_MOTOR,
        CAN_ID_CONTROLS_ODO,
        CAN_ID_BMS_PACK,
        CAN_ID_BMS_HEALTH,
        CAN_ID_SECURITY_IMU,
    }
)

# Indicator bit positions for CAN 0x102 B0
BIT_LEFT_TURN = 1 << 0
BIT_RIGHT_TURN = 1 << 1
BIT_HIGH_BEAM = 1 << 2
BIT_READY = 1 << 3
BIT_KICKSTAND_DOWN = 1 << 4
BIT_BRAKE_ACTIVE = 1 << 5
BIT_CHARGING = 1 << 6

# BMS hardware fault bit positions for CAN 0x202 B6
BMS_FAULT_OVERHEAT = 1 << 0
BMS_FAULT_CELL_IMBALANCE = 1 << 1
BMS_FAULT_OVERCURRENT = 1 << 2
BMS_FAULT_UNDERVOLTAGE = 1 << 3
BMS_FAULT_OVERVOLTAGE = 1 << 4


class RideMode(IntEnum):
    """Vehicle drive mode matching CAN 0x101 byte 4."""

    ECO = 0
    NORMAL = 1
    SPORT = 2

    @classmethod
    def from_value(cls, value: Union[int, str, "RideMode"]) -> "RideMode":
        """Parse RideMode from enum, integer, or string name."""
        if isinstance(value, cls):
            return value
        if isinstance(value, int):
            return cls(max(0, min(2, value)))
        normalized = str(value).strip().upper()
        if normalized in cls.__members__:
            return cls[normalized]
        raise ValueError(f"Unsupported ride mode: {value!r}")


@dataclass(frozen=True)
class VcuMotorFrame:
    """CAN 0x101: VCU / Motor telemetry."""

    speed_kmh: float  # uint16 speed_x10
    power_w: int  # int16 Watts (negative = regen)
    ride_mode: RideMode  # uint8 (0=ECO, 1=NORMAL, 2=SPORT)
    throttle_pct: int  # uint8 (0..100)
    motor_temp_c: float  # uint16 motor_temp_x10


@dataclass(frozen=True)
class ControlsOdoFrame:
    """CAN 0x102: Rider controls, indicator flags, odometer, trip, ambient light."""

    left_turn: bool
    right_turn: bool
    high_beam: bool
    ready: bool
    kickstand_down: bool
    brake_active: bool
    charging: bool
    odometer_km: float  # uint32 odometer_x10
    trip_km: float  # uint16 trip_x10
    ambient_lux_pct: int  # uint8 (0..100)

    @property
    def indicator_bitmask(self) -> int:
        mask = 0
        if self.left_turn:
            mask |= BIT_LEFT_TURN
        if self.right_turn:
            mask |= BIT_RIGHT_TURN
        if self.high_beam:
            mask |= BIT_HIGH_BEAM
        if self.ready:
            mask |= BIT_READY
        if self.kickstand_down:
            mask |= BIT_KICKSTAND_DOWN
        if self.brake_active:
            mask |= BIT_BRAKE_ACTIVE
        if self.charging:
            mask |= BIT_CHARGING
        return mask


@dataclass(frozen=True)
class BmsPackFrame:
    """CAN 0x201: BMS Pack electrical and thermal state."""

    soc_pct: float  # uint16 soc_x10 (0..1000)
    pack_voltage_v: float  # uint16 pack_voltage_x10
    pack_current_a: float  # int16 pack_current_x10 (+ discharge, - regen/charge)
    pack_temp_c: float  # int16 pack_temp_x10


@dataclass(frozen=True)
class BmsHealthFrame:
    """CAN 0x202: BMS Health, cell imbalance, cycles, hardware fault mask, load."""

    soh_pct: float  # uint16 soh_x10
    cell_delta_mv: int  # uint16 mV
    cycle_count: int  # uint16
    bms_hw_fault_mask: int  # uint8
    load_kg: int  # uint8


@dataclass(frozen=True)
class SecurityImuFrame:
    """CAN 0x301: Security IMU vibration and tilt angle."""

    imu_vibration_level: int  # uint8 (0..100)
    tilt_angle_deg: int  # uint8 (0..90)


DecodedCanFrame = Union[
    VcuMotorFrame,
    ControlsOdoFrame,
    BmsPackFrame,
    BmsHealthFrame,
    SecurityImuFrame,
]


def _clamp_int(value: float, low: int, high: int) -> int:
    rounded = int(round(value))
    if rounded < low:
        return low
    if rounded > high:
        return high
    return rounded


def pack_can_frame(can_id: int, data: bytes, can_dlc: int = CAN_DATA_LEN) -> bytes:
    """Wrap an 8-byte payload into a 16-byte Linux struct can_frame."""
    if len(data) != CAN_DATA_LEN:
        raise ValueError(f"CAN payload must be exactly {CAN_DATA_LEN} bytes, got {len(data)}")
    return struct.pack(CAN_FRAME_FMT, can_id & 0x7FF, can_dlc & 0xFF, data)


def unpack_can_frame(raw: bytes) -> Optional[Tuple[int, int, bytes]]:
    """Unpack a raw 16-byte struct can_frame. Returns None if malformed."""
    if not isinstance(raw, (bytes, bytearray)) or len(raw) != CAN_FRAME_SIZE:
        return None
    can_id, can_dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    return can_id, can_dlc, data


def encode_vcu_motor(frame: VcuMotorFrame) -> bytes:
    """Encode CAN 0x101 (VCU / Motor) into a 16-byte struct can_frame."""
    speed_x10 = _clamp_int(frame.speed_kmh * 10.0, 0, 65535)
    power_w = _clamp_int(frame.power_w, -32768, 32767)
    ride_mode = int(RideMode.from_value(frame.ride_mode))
    throttle_pct = _clamp_int(frame.throttle_pct, 0, 100)
    motor_temp_x10 = _clamp_int(frame.motor_temp_c * 10.0, 0, 65535)
    payload = struct.pack("<HhBBH", speed_x10, power_w, ride_mode, throttle_pct, motor_temp_x10)
    return pack_can_frame(CAN_ID_VCU_MOTOR, payload)


def encode_controls_odo(frame: ControlsOdoFrame) -> bytes:
    """Encode CAN 0x102 (Controls / ODO) into a 16-byte struct can_frame."""
    bitmask = frame.indicator_bitmask & 0x7F
    odometer_x10 = _clamp_int(frame.odometer_km * 10.0, 0, 0xFFFFFFFF)
    trip_x10 = _clamp_int(frame.trip_km * 10.0, 0, 65535)
    ambient_lux_pct = _clamp_int(frame.ambient_lux_pct, 0, 100)
    payload = struct.pack("<BIHB", bitmask, odometer_x10, trip_x10, ambient_lux_pct)
    return pack_can_frame(CAN_ID_CONTROLS_ODO, payload)


def encode_bms_pack(frame: BmsPackFrame) -> bytes:
    """Encode CAN 0x201 (BMS Pack) into a 16-byte struct can_frame."""
    soc_x10 = _clamp_int(frame.soc_pct * 10.0, 0, 1000)
    pack_voltage_x10 = _clamp_int(frame.pack_voltage_v * 10.0, 0, 65535)
    pack_current_x10 = _clamp_int(frame.pack_current_a * 10.0, -32768, 32767)
    pack_temp_x10 = _clamp_int(frame.pack_temp_c * 10.0, -32768, 32767)
    payload = struct.pack("<HHhh", soc_x10, pack_voltage_x10, pack_current_x10, pack_temp_x10)
    return pack_can_frame(CAN_ID_BMS_PACK, payload)


def encode_bms_health(frame: BmsHealthFrame) -> bytes:
    """Encode CAN 0x202 (BMS Health) into a 16-byte struct can_frame."""
    soh_x10 = _clamp_int(frame.soh_pct * 10.0, 0, 1000)
    cell_delta_mv = _clamp_int(frame.cell_delta_mv, 0, 65535)
    cycle_count = _clamp_int(frame.cycle_count, 0, 65535)
    hw_mask = _clamp_int(frame.bms_hw_fault_mask, 0, 255)
    load_kg = _clamp_int(frame.load_kg, 0, 255)
    payload = struct.pack("<HHHBB", soh_x10, cell_delta_mv, cycle_count, hw_mask, load_kg)
    return pack_can_frame(CAN_ID_BMS_HEALTH, payload)


def encode_security_imu(frame: SecurityImuFrame) -> bytes:
    """Encode CAN 0x301 (Security / IMU) into a 16-byte struct can_frame."""
    vibration = _clamp_int(frame.imu_vibration_level, 0, 100)
    tilt = _clamp_int(frame.tilt_angle_deg, 0, 90)
    payload = struct.pack("<BB6x", vibration, tilt)
    return pack_can_frame(CAN_ID_SECURITY_IMU, payload)


def encode_frame(frame: DecodedCanFrame) -> bytes:
    """Dispatch encoder for any typed VoltOS CAN frame dataclass."""
    if isinstance(frame, VcuMotorFrame):
        return encode_vcu_motor(frame)
    if isinstance(frame, ControlsOdoFrame):
        return encode_controls_odo(frame)
    if isinstance(frame, BmsPackFrame):
        return encode_bms_pack(frame)
    if isinstance(frame, BmsHealthFrame):
        return encode_bms_health(frame)
    if isinstance(frame, SecurityImuFrame):
        return encode_security_imu(frame)
    raise TypeError(f"Unsupported frame type: {type(frame)!r}")


def decode_can_frame(raw: bytes) -> Optional[DecodedCanFrame]:
    """Decode a 16-byte Linux struct can_frame into a typed frame dataclass.

    Safely returns None for malformed byte buffers, invalid DLC (dlc != 8),
    or unknown CAN IDs (TC-CAN-06).
    """
    unpacked = unpack_can_frame(raw)
    if unpacked is None:
        return None
    can_id, can_dlc, data = unpacked
    if can_dlc != CAN_DATA_LEN:
        return None

    if can_id == CAN_ID_VCU_MOTOR:
        speed_x10, power_w, ride_mode_raw, throttle_pct, motor_temp_x10 = struct.unpack(
            "<HhBBH", data
        )
        ride_mode = RideMode(ride_mode_raw) if ride_mode_raw in (0, 1, 2) else RideMode.NORMAL
        return VcuMotorFrame(
            speed_kmh=round(speed_x10 / 10.0, 1),
            power_w=power_w,
            ride_mode=ride_mode,
            throttle_pct=min(throttle_pct, 100),
            motor_temp_c=round(motor_temp_x10 / 10.0, 1),
        )

    if can_id == CAN_ID_CONTROLS_ODO:
        bitmask, odometer_x10, trip_x10, ambient_lux_pct = struct.unpack("<BIHB", data)
        return ControlsOdoFrame(
            left_turn=bool(bitmask & BIT_LEFT_TURN),
            right_turn=bool(bitmask & BIT_RIGHT_TURN),
            high_beam=bool(bitmask & BIT_HIGH_BEAM),
            ready=bool(bitmask & BIT_READY),
            kickstand_down=bool(bitmask & BIT_KICKSTAND_DOWN),
            brake_active=bool(bitmask & BIT_BRAKE_ACTIVE),
            charging=bool(bitmask & BIT_CHARGING),
            odometer_km=round(odometer_x10 / 10.0, 1),
            trip_km=round(trip_x10 / 10.0, 1),
            ambient_lux_pct=min(ambient_lux_pct, 100),
        )

    if can_id == CAN_ID_BMS_PACK:
        soc_x10, pack_voltage_x10, pack_current_x10, pack_temp_x10 = struct.unpack("<HHhh", data)
        return BmsPackFrame(
            soc_pct=round(soc_x10 / 10.0, 1),
            pack_voltage_v=round(pack_voltage_x10 / 10.0, 1),
            pack_current_a=round(pack_current_x10 / 10.0, 1),
            pack_temp_c=round(pack_temp_x10 / 10.0, 1),
        )

    if can_id == CAN_ID_BMS_HEALTH:
        soh_x10, cell_delta_mv, cycle_count, hw_mask, load_kg = struct.unpack("<HHHBB", data)
        return BmsHealthFrame(
            soh_pct=round(soh_x10 / 10.0, 1),
            cell_delta_mv=cell_delta_mv,
            cycle_count=cycle_count,
            bms_hw_fault_mask=hw_mask,
            load_kg=load_kg,
        )

    if can_id == CAN_ID_SECURITY_IMU:
        vibration, tilt = struct.unpack("<BB6x", data)
        return SecurityImuFrame(
            imu_vibration_level=min(vibration, 100),
            tilt_angle_deg=min(tilt, 90),
        )

    return None


class CanTransportSender:
    """Dual CAN transport sender supporting Linux SocketCAN (vcan0/can0) and SoftCAN UDP."""

    def __init__(
        self,
        udp_host: str = "127.0.0.1",
        udp_port: int = 9555,
        can_interface: Optional[str] = "vcan0",
        enable_udp: bool = True,
    ) -> None:
        self.udp_host = udp_host
        self.udp_port = udp_port
        self.can_interface = can_interface
        self.enable_udp = enable_udp

        self._udp_sock: Optional[socket.socket] = None
        self._can_sock: Optional[socket.socket] = None

        if self.enable_udp:
            self._udp_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)

        if self.can_interface and hasattr(socket, "AF_CAN") and hasattr(socket, "CAN_RAW"):
            try:
                can_sock = socket.socket(socket.AF_CAN, socket.SOCK_RAW, socket.CAN_RAW)
                can_sock.bind((self.can_interface,))
                self._can_sock = can_sock
                logger.info("SocketCAN bound successfully on interface %s", self.can_interface)
            except OSError as exc:
                logger.info(
                    "SocketCAN %s unavailable (%s); continuing with SoftCAN UDP %s:%d",
                    self.can_interface,
                    exc,
                    self.udp_host,
                    self.udp_port,
                )

    @property
    def socketcan_active(self) -> bool:
        return self._can_sock is not None

    @property
    def udp_active(self) -> bool:
        return self._udp_sock is not None

    def send_raw(self, raw_frame: bytes) -> None:
        """Send a 16-byte Linux struct can_frame over active transports."""
        if len(raw_frame) != CAN_FRAME_SIZE:
            raise ValueError(f"Expected {CAN_FRAME_SIZE}-byte CAN frame, got {len(raw_frame)}")

        if self._can_sock is not None:
            try:
                self._can_sock.send(raw_frame)
            except OSError as exc:
                logger.warning("SocketCAN send failed (%s); disabling SocketCAN socket", exc)
                try:
                    self._can_sock.close()
                except OSError:
                    pass
                self._can_sock = None

        if self._udp_sock is not None:
            try:
                self._udp_sock.sendto(raw_frame, (self.udp_host, self.udp_port))
            except OSError as exc:
                logger.debug("SoftCAN UDP send warning: %s", exc)

    def send_frame(self, frame: DecodedCanFrame) -> bytes:
        """Encode and transmit a typed CAN frame, returning the raw 16 bytes."""
        raw = encode_frame(frame)
        self.send_raw(raw)
        return raw

    def close(self) -> None:
        """Release underlying sockets cleanly."""
        if self._can_sock is not None:
            try:
                self._can_sock.close()
            except OSError:
                pass
            self._can_sock = None
        if self._udp_sock is not None:
            try:
                self._udp_sock.close()
            except OSError:
                pass
            self._udp_sock = None

    def __enter__(self) -> "CanTransportSender":
        return self

    def __exit__(self, *_: object) -> None:
        self.close()
