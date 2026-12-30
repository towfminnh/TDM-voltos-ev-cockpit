#pragma once

#include "auth_manager.hpp"
#include "can_protocol.hpp"
#include "compliance_guard.hpp"
#include "json_util.hpp"
#include "watchdog.hpp"

#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <vector>

namespace voltos {

struct AiUpdate {
    double dynamic_range_km = 0.0;
    double linear_range_km = 0.0;
    double wh_per_km = 28.0;
    double anomaly_score = 0.0;
    std::string bms_ai_status = "NORMAL";
    double inference_latency_ms = 0.0;
    std::string model_version = "1.0.0";
};

struct NavigationState {
    bool active = false;
    std::string provider = "VN_FALLBACK";
    std::string destination;
    std::string maneuver = "STRAIGHT";
    int distance_m = 0;
    std::string street_name;
    int eta_min = 0;
    double remaining_km = 0.0;
    bool in_lez_zone = false;
    std::string nearest_station = "AVES Swap Station - Tràng Tiền (0.4 km)";
};

struct PrivacySettings {
    bool gps_history_enabled = false;
    bool cloud_telemetry_enabled = false;
    bool diagnostic_sharing_enabled = false;
    bool offline_ai_only = true; // Enforced true per PDPL 2025
};

struct WarrantyClaim {
    std::string claim_id;
    std::string vehicle_id;
    std::string category;
    std::string description;
    std::string status = "SUBMITTED";
    std::string created_at;
};

struct CommandResult {
    int http_status = 200;
    JsonValue body;
};

struct AlertEvent {
    std::string vehicle_id;
    std::string severity; // "CRITICAL" | "HIGH"
    std::string code;
    int64_t timestamp_ms = 0;
};

/**
 * Thread-safe central vehicle telemetry, safety state machine, navigation,
 * e-Warranty, PDPL privacy, and simulation control state store.
 */
class VehicleState {
public:
    VehicleState(ComplianceGuard& compliance, AuthManager& auth, Watchdog& watchdog);

    /** Initializes per-vehicle privacy/warranty state from registry and profile. */
    void initialize_from_config();

    /** Applies a raw 16-byte CAN frame (ignores invalid frames safely). Returns newly raised alerts. */
    std::vector<AlertEvent> apply_can_frame(const struct can_frame& frame);

    /** Updates Edge AI prediction state and refreshes watchdog heartbeat. */
    void apply_ai_update(const AiUpdate& update, int64_t now_steady_ms = 0);

    /** Executes an authenticated vehicle command (LOCK, UNLOCK, CLEAR_THEFT_ALARM, SET_MODE, OVERRIDE_SPEED_LIMIT). */
    CommandResult execute_command(const std::string& vehicle_id,
                                  const std::string& command,
                                  const JsonValue& value);

    /** Updates Turn-by-Turn navigation payload for vehicle_id. */
    JsonValue update_navigation(const std::string& vehicle_id, const JsonValue& req);

    /** Returns e-Warranty card, ODO milestones, service history, and claims for vehicle_id. */
    JsonValue get_warranty_json(const std::string& vehicle_id) const;

    /** Submits a new warranty or roadside rescue claim for vehicle_id. */
    CommandResult submit_warranty_claim(const std::string& vehicle_id,
                                        const std::string& category,
                                        const std::string& description);

    /** Returns PDPL 2025 privacy toggles for vehicle_id. */
    JsonValue get_privacy_json(const std::string& vehicle_id) const;

    /** Updates PDPL 2025 privacy toggles for vehicle_id (offline_ai_only remains true). */
    JsonValue update_privacy(const std::string& vehicle_id, const JsonValue& req);

    /** Applies standalone demo control overrides (/api/v1/sim/control). Returns newly raised alerts. */
    std::vector<AlertEvent> apply_sim_control(const JsonValue& req);

    /** Tracks active WebSocket mobile connections for paired_app_connected badge. */
    void set_mobile_ws_connected(const std::string& vehicle_id, bool connected);

    /** Serializes the full canonical TelemetrySnapshot JSON matching 04_FLOWS_AND_PROTOCOLS.md. */
    JsonValue to_telemetry_json(int64_t now_steady_ms = 0) const;

    /** Serializes GET /api/v1/health response JSON. */
    JsonValue to_health_json(int64_t now_steady_ms = 0) const;

    /** Helper: current operational state string. */
    std::string operational_state() const;

    /** Helper: current wall-clock epoch milliseconds. */
    static int64_t current_epoch_ms();

    /** Helper: current UTC ISO-8601 timestamp. */
    static std::string current_iso8601_utc();

private:
    std::vector<AlertEvent> recompute_safety_and_state_locked();
    JsonValue navigation_to_json_locked(const NavigationState& nav) const;
    JsonValue privacy_to_json_locked(const std::string& vehicle_id, const PrivacySettings& p) const;

    ComplianceGuard& compliance_;
    AuthManager& auth_;
    Watchdog& watchdog_;

    int64_t start_steady_ms_ = 0;

    mutable std::mutex mutex_;

    // Active cockpit telemetry state
    std::string state_ = "PARKED"; // LOCKED | PARKED | DRIVING | THEFT_ALARM | CRITICAL_FAULT
    double actual_speed_kmh_ = 0.0;
    int display_speed_kmh_ = 0;
    int power_w_ = 0;
    RideMode ride_mode_ = RideMode::NORMAL;
    uint8_t throttle_pct_ = 0;
    double motor_temp_c_ = 32.0;
    double odometer_km_ = 1248.6;
    double trip_km_ = 14.3;
    uint8_t ambient_lux_pct_ = 75;
    bool auto_night_mode_ = false;
    bool motion_locked_ = false;
    double active_speed_limit_kmh_ = 50.0;

    // Indicators (CAN 0x102)
    bool left_turn_ = false;
    bool right_turn_ = false;
    bool high_beam_ = false;
    bool ready_ = true;
    bool kickstand_down_ = false;
    bool brake_active_ = false;
    bool charging_ = false;

    // BMS (CAN 0x201 & 0x202)
    double soc_pct_ = 82.0;
    double soh_pct_ = 97.2;
    double pack_voltage_v_ = 61.8;
    double pack_current_a_ = 0.0;
    double pack_temp_c_ = 33.5;
    uint16_t cell_delta_mv_ = 22;
    uint16_t cycle_count_ = 42;
    uint8_t hw_fault_mask_ = 0;
    uint8_t load_kg_ = 70;

    // Security / Safety (CAN 0x301 + Guards)
    uint8_t imu_vibration_level_ = 0;
    uint8_t tilt_angle_deg_ = 0;
    bool locked_ = false;
    bool theft_alarm_ = false;
    std::vector<std::string> critical_faults_;
    std::vector<std::string> warnings_;
    std::vector<std::string> prev_critical_faults_;
    bool prev_theft_alarm_ = false;

    // Edge AI state
    AiUpdate last_ai_{};
    bool has_ai_data_ = false;

    // Scoped per-vehicle stores
    std::map<std::string, NavigationState> navigation_by_vehicle_;
    std::map<std::string, PrivacySettings> privacy_by_vehicle_;
    std::map<std::string, std::vector<WarrantyClaim>> claims_by_vehicle_;
    std::map<std::string, int> mobile_ws_counts_;
    uint64_t claim_counter_ = 1;
};

} // namespace voltos
