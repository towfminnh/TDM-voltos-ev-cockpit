#include "can_protocol.hpp"

#include <algorithm>
#include <cmath>
#include <cstring>

namespace voltos {

namespace {

inline uint16_t read_u16_le(const uint8_t* p) {
    return static_cast<uint16_t>(static_cast<uint16_t>(p[0]) |
                                 (static_cast<uint16_t>(p[1]) << 8U));
}

inline int16_t read_i16_le(const uint8_t* p) {
    uint16_t raw = read_u16_le(p);
    int16_t val = 0;
    std::memcpy(&val, &raw, sizeof(val));
    return val;
}

inline uint32_t read_u32_le(const uint8_t* p) {
    return static_cast<uint32_t>(p[0]) |
           (static_cast<uint32_t>(p[1]) << 8U) |
           (static_cast<uint32_t>(p[2]) << 16U) |
           (static_cast<uint32_t>(p[3]) << 24U);
}

inline void write_u16_le(uint8_t* p, uint16_t v) {
    p[0] = static_cast<uint8_t>(v & 0xFFU);
    p[1] = static_cast<uint8_t>((v >> 8U) & 0xFFU);
}

inline void write_i16_le(uint8_t* p, int16_t v) {
    uint16_t raw = 0;
    std::memcpy(&raw, &v, sizeof(raw));
    write_u16_le(p, raw);
}

inline void write_u32_le(uint8_t* p, uint32_t v) {
    p[0] = static_cast<uint8_t>(v & 0xFFU);
    p[1] = static_cast<uint8_t>((v >> 8U) & 0xFFU);
    p[2] = static_cast<uint8_t>((v >> 16U) & 0xFFU);
    p[3] = static_cast<uint8_t>((v >> 24U) & 0xFFU);
}

inline uint16_t clamp_u16(double val) {
    double r = std::round(val);
    if (r < 0.0) return 0U;
    if (r > 65535.0) return 65535U;
    return static_cast<uint16_t>(r);
}

inline int16_t clamp_i16(double val) {
    double r = std::round(val);
    if (r < -32768.0) return -32768;
    if (r > 32767.0) return 32767;
    return static_cast<int16_t>(r);
}

inline uint32_t clamp_u32(double val) {
    double r = std::round(val);
    if (r < 0.0) return 0U;
    if (r > 4294967295.0) return 4294967295U;
    return static_cast<uint32_t>(r);
}

} // namespace

std::string ride_mode_to_string(RideMode mode) {
    switch (mode) {
        case RideMode::ECO:    return "ECO";
        case RideMode::NORMAL: return "NORMAL";
        case RideMode::SPORT:  return "SPORT";
    }
    return "NORMAL";
}

RideMode ride_mode_from_string(const std::string& mode_str) {
    if (mode_str == "ECO") return RideMode::ECO;
    if (mode_str == "SPORT") return RideMode::SPORT;
    return RideMode::NORMAL;
}

struct can_frame encode_vcu_motor(const VcuMotorFrame& data) {
    struct can_frame frame{};
    frame.can_id = CAN_ID_VCU_MOTOR;
    frame.can_dlc = 8;
    write_u16_le(&frame.data[0], clamp_u16(data.speed_kmh * 10.0));
    write_i16_le(&frame.data[2], data.power_w);
    frame.data[4] = static_cast<uint8_t>(data.ride_mode);
    frame.data[5] = std::min<uint8_t>(data.throttle_pct, 100U);
    write_u16_le(&frame.data[6], clamp_u16(data.motor_temp_c * 10.0));
    return frame;
}

struct can_frame encode_controls_odo(const ControlsOdoFrame& data) {
    struct can_frame frame{};
    frame.can_id = CAN_ID_CONTROLS_ODO;
    frame.can_dlc = 8;
    uint8_t mask = 0;
    if (data.left_turn)      mask |= CTRL_BIT_LEFT_TURN;
    if (data.right_turn)     mask |= CTRL_BIT_RIGHT_TURN;
    if (data.high_beam)      mask |= CTRL_BIT_HIGH_BEAM;
    if (data.ready)          mask |= CTRL_BIT_READY;
    if (data.kickstand_down) mask |= CTRL_BIT_KICKSTAND_DOWN;
    if (data.brake_active)   mask |= CTRL_BIT_BRAKE_ACTIVE;
    if (data.charging)       mask |= CTRL_BIT_CHARGING;
    frame.data[0] = mask;
    write_u32_le(&frame.data[1], clamp_u32(data.odometer_km * 10.0));
    write_u16_le(&frame.data[5], clamp_u16(data.trip_km * 10.0));
    frame.data[7] = std::min<uint8_t>(data.ambient_lux_pct, 100U);
    return frame;
}

struct can_frame encode_bms_pack(const BmsPackFrame& data) {
    struct can_frame frame{};
    frame.can_id = CAN_ID_BMS_PACK;
    frame.can_dlc = 8;
    write_u16_le(&frame.data[0], clamp_u16(std::clamp(data.soc_pct, 0.0, 100.0) * 10.0));
    write_u16_le(&frame.data[2], clamp_u16(data.pack_voltage_v * 10.0));
    write_i16_le(&frame.data[4], clamp_i16(data.pack_current_a * 10.0));
    write_i16_le(&frame.data[6], clamp_i16(data.pack_temp_c * 10.0));
    return frame;
}

struct can_frame encode_bms_health(const BmsHealthFrame& data) {
    struct can_frame frame{};
    frame.can_id = CAN_ID_BMS_HEALTH;
    frame.can_dlc = 8;
    write_u16_le(&frame.data[0], clamp_u16(std::clamp(data.soh_pct, 0.0, 100.0) * 10.0));
    write_u16_le(&frame.data[2], data.cell_delta_mv);
    write_u16_le(&frame.data[4], data.cycle_count);
    frame.data[6] = data.hw_fault_mask;
    frame.data[7] = data.load_kg;
    return frame;
}

struct can_frame encode_security_imu(const SecurityImuFrame& data) {
    struct can_frame frame{};
    frame.can_id = CAN_ID_SECURITY_IMU;
    frame.can_dlc = 8;
    frame.data[0] = std::min<uint8_t>(data.imu_vibration_level, 100U);
    frame.data[1] = std::min<uint8_t>(data.tilt_angle_deg, 90U);
    // Bytes 2..7 reserved (zeroed)
    return frame;
}

bool decode_can_frame(const struct can_frame& raw, DecodedCanFrame& out) {
    out = DecodedCanFrame{};

    // Reject malformed DLC or non-standard frames (EFF/RTR/ERR)
    if (raw.can_dlc != 8U) {
        return false;
    }
    if ((raw.can_id & (CAN_EFF_FLAG | CAN_RTR_FLAG | CAN_ERR_FLAG)) != 0U) {
        return false;
    }

    const uint32_t id = raw.can_id & CAN_SFF_MASK;
    switch (id) {
        case CAN_ID_VCU_MOTOR: {
            out.type = CanFrameType::VCU_MOTOR;
            out.vcu_motor.speed_kmh = static_cast<double>(read_u16_le(&raw.data[0])) / 10.0;
            out.vcu_motor.power_w = read_i16_le(&raw.data[2]);
            uint8_t mode_byte = raw.data[4];
            if (mode_byte == 0U) {
                out.vcu_motor.ride_mode = RideMode::ECO;
            } else if (mode_byte == 2U) {
                out.vcu_motor.ride_mode = RideMode::SPORT;
            } else {
                out.vcu_motor.ride_mode = RideMode::NORMAL;
            }
            out.vcu_motor.throttle_pct = std::min<uint8_t>(raw.data[5], 100U);
            out.vcu_motor.motor_temp_c = static_cast<double>(read_u16_le(&raw.data[6])) / 10.0;
            return true;
        }
        case CAN_ID_CONTROLS_ODO: {
            out.type = CanFrameType::CONTROLS_ODO;
            uint8_t mask = raw.data[0];
            out.controls_odo.left_turn      = (mask & CTRL_BIT_LEFT_TURN) != 0U;
            out.controls_odo.right_turn     = (mask & CTRL_BIT_RIGHT_TURN) != 0U;
            out.controls_odo.high_beam      = (mask & CTRL_BIT_HIGH_BEAM) != 0U;
            out.controls_odo.ready          = (mask & CTRL_BIT_READY) != 0U;
            out.controls_odo.kickstand_down = (mask & CTRL_BIT_KICKSTAND_DOWN) != 0U;
            out.controls_odo.brake_active   = (mask & CTRL_BIT_BRAKE_ACTIVE) != 0U;
            out.controls_odo.charging       = (mask & CTRL_BIT_CHARGING) != 0U;
            out.controls_odo.odometer_km    = static_cast<double>(read_u32_le(&raw.data[1])) / 10.0;
            out.controls_odo.trip_km        = static_cast<double>(read_u16_le(&raw.data[5])) / 10.0;
            out.controls_odo.ambient_lux_pct = std::min<uint8_t>(raw.data[7], 100U);
            return true;
        }
        case CAN_ID_BMS_PACK: {
            out.type = CanFrameType::BMS_PACK;
            out.bms_pack.soc_pct        = std::clamp(static_cast<double>(read_u16_le(&raw.data[0])) / 10.0, 0.0, 100.0);
            out.bms_pack.pack_voltage_v = static_cast<double>(read_u16_le(&raw.data[2])) / 10.0;
            out.bms_pack.pack_current_a = static_cast<double>(read_i16_le(&raw.data[4])) / 10.0;
            out.bms_pack.pack_temp_c    = static_cast<double>(read_i16_le(&raw.data[6])) / 10.0;
            return true;
        }
        case CAN_ID_BMS_HEALTH: {
            out.type = CanFrameType::BMS_HEALTH;
            out.bms_health.soh_pct       = std::clamp(static_cast<double>(read_u16_le(&raw.data[0])) / 10.0, 0.0, 100.0);
            out.bms_health.cell_delta_mv = read_u16_le(&raw.data[2]);
            out.bms_health.cycle_count   = read_u16_le(&raw.data[4]);
            out.bms_health.hw_fault_mask = raw.data[6];
            out.bms_health.load_kg       = raw.data[7];
            return true;
        }
        case CAN_ID_SECURITY_IMU: {
            out.type = CanFrameType::SECURITY_IMU;
            out.security_imu.imu_vibration_level = std::min<uint8_t>(raw.data[0], 100U);
            out.security_imu.tilt_angle_deg      = std::min<uint8_t>(raw.data[1], 90U);
            return true;
        }
        default:
            return false;
    }
}

} // namespace voltos
