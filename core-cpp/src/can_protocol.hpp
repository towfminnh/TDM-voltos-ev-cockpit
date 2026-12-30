#pragma once

#include <cstdint>
#include <linux/can.h>
#include <string>

namespace voltos {

// Exact 11-bit standard CAN frame IDs per 04_FLOWS_AND_PROTOCOLS.md Section 2
constexpr uint32_t CAN_ID_VCU_MOTOR    = 0x101U;
constexpr uint32_t CAN_ID_CONTROLS_ODO = 0x102U;
constexpr uint32_t CAN_ID_BMS_PACK     = 0x201U;
constexpr uint32_t CAN_ID_BMS_HEALTH   = 0x202U;
constexpr uint32_t CAN_ID_SECURITY_IMU = 0x301U;

// Control indicator bitmask (CAN 0x102 Byte 0)
constexpr uint8_t CTRL_BIT_LEFT_TURN      = 0x01U;
constexpr uint8_t CTRL_BIT_RIGHT_TURN     = 0x02U;
constexpr uint8_t CTRL_BIT_HIGH_BEAM      = 0x04U;
constexpr uint8_t CTRL_BIT_READY          = 0x08U;
constexpr uint8_t CTRL_BIT_KICKSTAND_DOWN = 0x10U;
constexpr uint8_t CTRL_BIT_BRAKE_ACTIVE   = 0x20U;
constexpr uint8_t CTRL_BIT_CHARGING       = 0x40U;

// BMS hardware fault bitmask (CAN 0x202 Byte 6)
constexpr uint8_t BMS_FAULT_OVERHEAT       = 0x01U;
constexpr uint8_t BMS_FAULT_CELL_IMBALANCE = 0x02U;
constexpr uint8_t BMS_FAULT_OVERCURRENT    = 0x04U;
constexpr uint8_t BMS_FAULT_UNDERVOLTAGE   = 0x08U;
constexpr uint8_t BMS_FAULT_OVERVOLTAGE    = 0x10U;

static_assert(sizeof(struct can_frame) == 16, "Linux struct can_frame must be exactly 16 bytes");

enum class RideMode : uint8_t {
    ECO    = 0,
    NORMAL = 1,
    SPORT  = 2
};

std::string ride_mode_to_string(RideMode mode);
RideMode ride_mode_from_string(const std::string& mode_str);

/** CAN 0x101 — VCU / Motor telemetry (20 Hz). */
struct VcuMotorFrame {
    double speed_kmh = 0.0;        // km/h (scaled x10 uint16)
    int16_t power_w = 0;           // Watts (signed int16; negative = regen)
    RideMode ride_mode = RideMode::NORMAL;
    uint8_t throttle_pct = 0;      // 0..100 %
    double motor_temp_c = 25.0;    // degC (scaled x10 uint16)
};

/** CAN 0x102 — Controls, indicators, odometer, and ambient light (10 Hz). */
struct ControlsOdoFrame {
    bool left_turn = false;
    bool right_turn = false;
    bool high_beam = false;
    bool ready = false;
    bool kickstand_down = false;
    bool brake_active = false;
    bool charging = false;
    double odometer_km = 0.0;      // km (scaled x10 uint32)
    double trip_km = 0.0;          // km (scaled x10 uint16)
    uint8_t ambient_lux_pct = 80;  // 0..100 (<35 triggers Auto Night Mode)
};

/** CAN 0x201 — BMS pack telemetry (10 Hz). */
struct BmsPackFrame {
    double soc_pct = 80.0;         // % (scaled x10 uint16, 0..1000)
    double pack_voltage_v = 60.0;  // V (scaled x10 uint16)
    double pack_current_a = 0.0;   // A (scaled x10 int16; positive = discharge, negative = regen/charge)
    double pack_temp_c = 30.0;     // degC (scaled x10 int16)
};

/** CAN 0x202 — BMS health & fault mask (2 Hz). */
struct BmsHealthFrame {
    double soh_pct = 97.0;         // % (scaled x10 uint16)
    uint16_t cell_delta_mv = 20;   // mV
    uint16_t cycle_count = 0;
    uint8_t hw_fault_mask = 0;
    uint8_t load_kg = 70;          // estimated payload kg
};

/** CAN 0x301 — Security / IMU telemetry (5 Hz). */
struct SecurityImuFrame {
    uint8_t imu_vibration_level = 0; // 0..100 (>= 70 while locked triggers THEFT_ALARM)
    uint8_t tilt_angle_deg = 0;      // 0..90
};

enum class CanFrameType {
    INVALID,
    VCU_MOTOR,
    CONTROLS_ODO,
    BMS_PACK,
    BMS_HEALTH,
    SECURITY_IMU
};

struct DecodedCanFrame {
    CanFrameType type = CanFrameType::INVALID;
    VcuMotorFrame vcu_motor{};
    ControlsOdoFrame controls_odo{};
    BmsPackFrame bms_pack{};
    BmsHealthFrame bms_health{};
    SecurityImuFrame security_imu{};
};

// Pure little-endian encoders producing 8-byte standard CAN frames (can_dlc = 8)
struct can_frame encode_vcu_motor(const VcuMotorFrame& data);
struct can_frame encode_controls_odo(const ControlsOdoFrame& data);
struct can_frame encode_bms_pack(const BmsPackFrame& data);
struct can_frame encode_bms_health(const BmsHealthFrame& data);
struct can_frame encode_security_imu(const SecurityImuFrame& data);

// Pure decoder; rejects unknown CAN IDs, extended/error/RTR flags, and dlc != 8 safely
bool decode_can_frame(const struct can_frame& raw, DecodedCanFrame& out);

} // namespace voltos
