"""Unit tests for VoltOS 16-byte Linux CAN protocol codec (TC-CAN-01 .. TC-CAN-06)."""

from __future__ import annotations

import socket
import struct

import pytest

from voltos_ai.can_codec import (
    BIT_BRAKE_ACTIVE,
    BIT_CHARGING,
    BIT_HIGH_BEAM,
    BIT_KICKSTAND_DOWN,
    BIT_LEFT_TURN,
    BIT_READY,
    BIT_RIGHT_TURN,
    BMS_FAULT_CELL_IMBALANCE,
    BMS_FAULT_OVERCURRENT,
    BMS_FAULT_OVERHEAT,
    BMS_FAULT_OVERVOLTAGE,
    BMS_FAULT_UNDERVOLTAGE,
    CAN_FRAME_FMT,
    CAN_FRAME_SIZE,
    CAN_ID_BMS_HEALTH,
    CAN_ID_BMS_PACK,
    CAN_ID_CONTROLS_ODO,
    CAN_ID_SECURITY_IMU,
    CAN_ID_VCU_MOTOR,
    BmsHealthFrame,
    BmsPackFrame,
    CanTransportSender,
    ControlsOdoFrame,
    RideMode,
    SecurityImuFrame,
    VcuMotorFrame,
    decode_can_frame,
    encode_bms_health,
    encode_bms_pack,
    encode_controls_odo,
    encode_security_imu,
    encode_vcu_motor,
    pack_can_frame,
)


def test_tc_can_01_vcu_motor_roundtrip_and_layout() -> None:
    """TC-CAN-01: CAN 0x101 speed, negative regen power, ride mode, throttle, motor temp."""
    frame = VcuMotorFrame(
        speed_kmh=34.6,
        power_w=-720,
        ride_mode=RideMode.SPORT,
        throttle_pct=18,
        motor_temp_c=48.3,
    )
    raw = encode_vcu_motor(frame)
    assert len(raw) == CAN_FRAME_SIZE == 16

    can_id, dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    assert can_id == CAN_ID_VCU_MOTOR == 0x101
    assert dlc == 8
    # Verify exact little-endian byte layout <HhBBH
    assert data == struct.pack("<HhBBH", 346, -720, 2, 18, 483)

    decoded = decode_can_frame(raw)
    assert isinstance(decoded, VcuMotorFrame)
    assert abs(decoded.speed_kmh - 34.6) <= 0.1
    assert decoded.power_w == -720
    assert decoded.ride_mode == RideMode.SPORT
    assert decoded.throttle_pct == 18
    assert abs(decoded.motor_temp_c - 48.3) <= 0.1

    # Also test positive power across ECO and NORMAL
    for mode, pwr in ((RideMode.ECO, 1450), (RideMode.NORMAL, 2890)):
        f2 = VcuMotorFrame(speed_kmh=42.1, power_w=pwr, ride_mode=mode, throttle_pct=75, motor_temp_c=55.9)
        d2 = decode_can_frame(encode_vcu_motor(f2))
        assert d2 == f2


def test_tc_can_02_controls_odo_roundtrip_and_bitmask() -> None:
    """TC-CAN-02: CAN 0x102 all 7 indicator bits, 32-bit ODO, 16-bit Trip, ambient lux."""
    frame = ControlsOdoFrame(
        left_turn=True,
        right_turn=False,
        high_beam=True,
        ready=True,
        kickstand_down=False,
        brake_active=True,
        charging=False,
        odometer_km=123456.7,
        trip_km=248.9,
        ambient_lux_pct=25,
    )
    raw = encode_controls_odo(frame)
    assert len(raw) == 16

    can_id, dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    assert can_id == CAN_ID_CONTROLS_ODO == 0x102
    assert dlc == 8
    expected_mask = BIT_LEFT_TURN | BIT_HIGH_BEAM | BIT_READY | BIT_BRAKE_ACTIVE
    assert data == struct.pack("<BIHB", expected_mask, 1234567, 2489, 25)

    decoded = decode_can_frame(raw)
    assert decoded == frame

    # Verify remaining bits (right_turn, kickstand_down, charging) individually
    frame_alt = ControlsOdoFrame(
        left_turn=False,
        right_turn=True,
        high_beam=False,
        ready=False,
        kickstand_down=True,
        brake_active=False,
        charging=True,
        odometer_km=0.0,
        trip_km=0.0,
        ambient_lux_pct=95,
    )
    raw_alt = encode_controls_odo(frame_alt)
    _, _, data_alt = struct.unpack(CAN_FRAME_FMT, raw_alt)
    assert data_alt[0] == (BIT_RIGHT_TURN | BIT_KICKSTAND_DOWN | BIT_CHARGING)
    assert decode_can_frame(raw_alt) == frame_alt


def test_tc_can_03_bms_pack_signed_current_and_temp() -> None:
    """TC-CAN-03: CAN 0x201 SOC, pack voltage, signed regen/discharge current, signed temp."""
    # Negative current (regen/charging) & negative temperature edge case
    frame_cold_regen = BmsPackFrame(
        soc_pct=78.4,
        pack_voltage_v=61.8,
        pack_current_a=-18.5,
        pack_temp_c=-4.2,
    )
    raw = encode_bms_pack(frame_cold_regen)
    assert len(raw) == 16
    can_id, dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    assert can_id == CAN_ID_BMS_PACK == 0x201
    assert dlc == 8
    assert data == struct.pack("<HHhh", 784, 618, -185, -42)
    assert decode_can_frame(raw) == frame_cold_regen

    # High discharge current & QCVN overheat temperature
    frame_hot = BmsPackFrame(
        soc_pct=15.2,
        pack_voltage_v=49.3,
        pack_current_a=132.4,
        pack_temp_c=64.8,
    )
    decoded_hot = decode_can_frame(encode_bms_pack(frame_hot))
    assert decoded_hot == frame_hot


def test_tc_can_04_bms_health_no_overflow() -> None:
    """TC-CAN-04: CAN 0x202 SOH, cell delta mV, cycles, hw fault mask, load kg."""
    full_mask = (
        BMS_FAULT_OVERHEAT
        | BMS_FAULT_CELL_IMBALANCE
        | BMS_FAULT_OVERCURRENT
        | BMS_FAULT_UNDERVOLTAGE
        | BMS_FAULT_OVERVOLTAGE
    )
    frame = BmsHealthFrame(
        soh_pct=96.5,
        cell_delta_mv=385,
        cycle_count=1420,
        bms_hw_fault_mask=full_mask,
        load_kg=135,
    )
    raw = encode_bms_health(frame)
    assert len(raw) == 16
    can_id, dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    assert can_id == CAN_ID_BMS_HEALTH == 0x202
    assert dlc == 8
    assert data == struct.pack("<HHHBB", 965, 385, 1420, full_mask, 135)
    assert decode_can_frame(raw) == frame


def test_tc_can_05_security_imu_vibration_and_tilt() -> None:
    """TC-CAN-05: CAN 0x301 IMU vibration >= 70 triggers theft condition & tilt angle."""
    frame = SecurityImuFrame(imu_vibration_level=85, tilt_angle_deg=24)
    raw = encode_security_imu(frame)
    assert len(raw) == 16

    can_id, dlc, data = struct.unpack(CAN_FRAME_FMT, raw)
    assert can_id == CAN_ID_SECURITY_IMU == 0x301
    assert dlc == 8
    assert data == struct.pack("<BB6x", 85, 24)
    assert data[2:] == b"\x00\x00\x00\x00\x00\x00"

    decoded = decode_can_frame(raw)
    assert decoded == frame
    assert decoded.imu_vibration_level >= 70


@pytest.mark.parametrize(
    "bad_raw",
    [
        b"",
        b"\x01\x02\x03",
        b"\x00" * 15,
        b"\x00" * 17,
        pack_can_frame(0x7FF, b"\x00" * 8, can_dlc=8),  # Unknown CAN ID
        pack_can_frame(0x555, b"\x11" * 8, can_dlc=8),  # Unknown CAN ID
        pack_can_frame(CAN_ID_VCU_MOTOR, b"\x00" * 8, can_dlc=4),  # Invalid DLC != 8
        pack_can_frame(CAN_ID_BMS_PACK, b"\x00" * 8, can_dlc=0),  # Invalid DLC == 0
    ],
)
def test_tc_can_06_malformed_or_unknown_frames_ignored(bad_raw: bytes) -> None:
    """TC-CAN-06: Malformed bytes, invalid DLC, or unknown CAN ID safely return None."""
    assert decode_can_frame(bad_raw) is None


def test_softcan_udp_sender_roundtrip() -> None:
    """Verify CanTransportSender delivers exact 16-byte struct can_frame over SoftCAN UDP."""
    rx_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    rx_sock.bind(("127.0.0.1", 0))
    rx_sock.settimeout(2.0)
    _, rx_port = rx_sock.getsockname()

    try:
        with CanTransportSender(
            udp_host="127.0.0.1",
            udp_port=rx_port,
            can_interface=None,
            enable_udp=True,
        ) as tx:
            sent_frame = VcuMotorFrame(
                speed_kmh=29.5,
                power_w=1650,
                ride_mode=RideMode.NORMAL,
                throttle_pct=55,
                motor_temp_c=40.2,
            )
            tx.send_frame(sent_frame)

        received_raw, _ = rx_sock.recvfrom(64)
        assert len(received_raw) == 16
        assert decode_can_frame(received_raw) == sent_frame
    finally:
        rx_sock.close()
