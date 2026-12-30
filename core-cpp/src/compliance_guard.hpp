#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace voltos {

/**
 * Signed Vehicle Profile loaded from config/vehicle_profile.json.
 * Enforces Vietnam regulatory invariants (Luật TTATGTĐB 2024, QCVN 14:2024, QCVN 31:2026).
 */
struct VehicleProfile {
    std::string vehicle_id = "AVES-VN-2027-0001";
    std::string vin = "RLVAV2027HN000001";
    std::string model_name = "AVES Nova S1";
    std::string manufacturer = "AVES Mobility Vietnam";
    std::string vehicle_class = "ELECTRIC_MOPED";
    int legal_max_speed_kmh = 50;
    int legal_max_power_w = 4000;
    double nominal_range_km = 100.0;
    double battery_kwh = 2.8;
    double battery_nominal_v = 60.0;

    // QCVN 31:2026/BXD BMS critical limits
    double max_pack_temp_c = 55.0;
    uint16_t max_cell_delta_mv = 300;
    double min_pack_voltage_v = 42.0;
    double max_pack_voltage_v = 67.2;
    double max_discharge_current_a = 120.0;

    // QCVN 14:2024/BGTVT speed bias & Nghị định 168/2024 Motion Lock
    double qcvn_speed_bias_factor = 1.03;
    double motion_lock_speed_kmh = 5.0;

    std::string os_version = "VoltOS 1.0.0-embedded";
    std::string firmware_version = "VCU-2027.04-QCVN";
};

struct BmsSafetyInput {
    double soc_pct = 80.0;
    double pack_voltage_v = 60.0;
    double pack_current_a = 0.0;
    double pack_temp_c = 30.0;
    uint16_t cell_delta_mv = 20;
    uint8_t hw_fault_mask = 0;
};

struct SafetyEvaluation {
    std::vector<std::string> critical_faults;
    std::vector<std::string> warnings;
};

/**
 * Compliance & Safety Guard enforcing Vietnam EV legal invariants:
 * - SHA-256 verification of vehicle_profile.json against vehicle_profile.sha256
 * - Luật TTATGTĐB 2024 class speed & power ceiling enforcement
 * - QCVN 14:2024/BGTVT speedometer positive bias
 * - QCVN 31:2026/BXD BMS critical fault thresholds
 * - Nghị định 168/2024/NĐ-CP Motion Lock (> 5.0 km/h)
 */
class ComplianceGuard {
public:
    ComplianceGuard() = default;

    /**
     * Loads vehicle_profile.json and verifies its SHA-256 digest against vehicle_profile.sha256.
     * Returns true if profile parsed cleanly; check is_profile_sha256_valid() for signature result.
     */
    bool load_and_verify(const std::string& profile_path, const std::string& sha256_path);

    /** Computes lowercase hex SHA-256 of arbitrary bytes using OpenSSL EVP. */
    static std::string sha256_hex(const std::string& bytes);

    /** Verifies file contents against an expected hex digest file. */
    static bool verify_file_sha256(const std::string& file_path, const std::string& sha256_path);

    const VehicleProfile& profile() const { return profile_; }
    bool is_profile_sha256_valid() const { return profile_sha256_valid_; }
    uint64_t tamper_event_count() const { return tamper_events_; }

    /**
     * QCVN 14:2024/BGTVT positive speedometer bias:
     * v_disp = 0 when v_actual <= 0; otherwise ceil(v_actual * 1.03),
     * guaranteed to satisfy v_actual <= v_disp <= 1.1 * v_actual + 4.
     */
    int compute_display_speed_qcvn14(double actual_speed_kmh) const;

    /** Luật TTATGTĐB 2024 speed clamping to [0, legal_max_speed_kmh]. */
    double clamp_speed_kmh(double raw_speed_kmh) const;

    /** Luật TTATGTĐB 2024 positive power clamping to <= legal_max_power_w (regen preserved). */
    int clamp_power_w(int raw_power_w) const;

    /**
     * Validates a runtime speed limit override command.
     * Rejects (> legal_max_speed_kmh or <= 0) and logs a tamper event.
     */
    bool validate_speed_limit_override(double requested_limit_kmh);

    /** Nghị định 168/2024/NĐ-CP Motion Lock (> 5.0 km/h). */
    bool is_motion_locked(double speed_kmh) const;

    /** QCVN 31:2026/BXD BMS critical threshold & warning evaluation. */
    SafetyEvaluation evaluate_bms_safety(const BmsSafetyInput& input, bool ai_degraded) const;

private:
    VehicleProfile profile_{};
    bool profile_sha256_valid_ = false;
    uint64_t tamper_events_ = 0;
};

} // namespace voltos
