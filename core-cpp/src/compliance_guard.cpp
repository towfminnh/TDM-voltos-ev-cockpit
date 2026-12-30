#include "compliance_guard.hpp"
#include "can_protocol.hpp"
#include "json_util.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <sstream>

namespace voltos {

namespace {

bool read_entire_file(const std::string& path, std::string& out) {
    std::ifstream ifs(path, std::ios::binary);
    if (!ifs.is_open()) {
        return false;
    }
    std::ostringstream oss;
    oss << ifs.rdbuf();
    out = oss.str();
    return true;
}

std::string extract_hex_digest(const std::string& content) {
    std::string hex;
    hex.reserve(64);
    for (char c : content) {
        if (std::isxdigit(static_cast<unsigned char>(c))) {
            hex.push_back(static_cast<char>(std::tolower(static_cast<unsigned char>(c))));
            if (hex.size() == 64) {
                break;
            }
        } else if (!hex.empty()) {
            break;
        }
    }
    return hex;
}

} // namespace

std::string ComplianceGuard::sha256_hex(const std::string& bytes) {
    unsigned char hash[EVP_MAX_MD_SIZE];
    unsigned int hash_len = 0;
    if (EVP_Digest(bytes.data(), bytes.size(), hash, &hash_len, EVP_sha256(), nullptr) != 1) {
        return {};
    }
    std::string out;
    out.reserve(hash_len * 2);
    char buf[3];
    for (unsigned int i = 0; i < hash_len; ++i) {
        std::snprintf(buf, sizeof(buf), "%02x", static_cast<unsigned int>(hash[i]));
        out += buf;
    }
    return out;
}

bool ComplianceGuard::verify_file_sha256(const std::string& file_path, const std::string& sha256_path) {
    std::string file_bytes;
    std::string sha_text;
    if (!read_entire_file(file_path, file_bytes) || !read_entire_file(sha256_path, sha_text)) {
        return false;
    }
    std::string computed = sha256_hex(file_bytes);
    std::string expected = extract_hex_digest(sha_text);
    if (computed.size() != 64 || expected.size() != 64) {
        return false;
    }
    return CRYPTO_memcmp(computed.data(), expected.data(), 64) == 0;
}

bool ComplianceGuard::load_and_verify(const std::string& profile_path, const std::string& sha256_path) {
    std::string profile_bytes;
    if (!read_entire_file(profile_path, profile_bytes)) {
        profile_sha256_valid_ = false;
        return false;
    }

    JsonValue root;
    std::string parse_err;
    if (!JsonValue::parse(profile_bytes, root, &parse_err) || !root.is_object()) {
        std::cerr << "[COMPLIANCE] Failed to parse vehicle profile: " << parse_err << "\n";
        profile_sha256_valid_ = false;
        return false;
    }

    VehicleProfile p{};
    p.vehicle_id           = root.get("vehicle_id").as_string_or(p.vehicle_id);
    p.vin                  = root.get("vin").as_string_or(p.vin);
    p.model_name           = root.get("model_name").as_string_or(p.model_name);
    p.manufacturer         = root.get("manufacturer").as_string_or(p.manufacturer);
    p.vehicle_class        = root.get("vehicle_class").as_string_or(p.vehicle_class);
    p.legal_max_speed_kmh  = static_cast<int>(root.get("legal_max_speed_kmh").as_int(p.legal_max_speed_kmh));
    p.legal_max_power_w    = static_cast<int>(root.get("legal_max_power_w").as_int(p.legal_max_power_w));
    p.nominal_range_km     = root.get("nominal_range_km").as_double(p.nominal_range_km);
    p.battery_kwh          = root.get("battery_kwh").as_double(p.battery_kwh);
    p.battery_nominal_v    = root.get("battery_nominal_v").as_double(p.battery_nominal_v);
    p.qcvn_speed_bias_factor = root.get("qcvn_speed_bias_factor").as_double(p.qcvn_speed_bias_factor);
    p.motion_lock_speed_kmh  = root.get("motion_lock_speed_kmh").as_double(p.motion_lock_speed_kmh);
    p.os_version           = root.get("os_version").as_string_or(p.os_version);
    p.firmware_version     = root.get("firmware_version").as_string_or(p.firmware_version);

    if (root.has("bms_limits") && root.get("bms_limits").is_object()) {
        const auto& bms = root.get("bms_limits");
        p.max_pack_temp_c         = bms.get("max_pack_temp_c").as_double(p.max_pack_temp_c);
        p.max_cell_delta_mv       = static_cast<uint16_t>(bms.get("max_cell_delta_mv").as_int(p.max_cell_delta_mv));
        p.min_pack_voltage_v      = bms.get("min_pack_voltage_v").as_double(p.min_pack_voltage_v);
        p.max_pack_voltage_v      = bms.get("max_pack_voltage_v").as_double(p.max_pack_voltage_v);
        p.max_discharge_current_a = bms.get("max_discharge_current_a").as_double(p.max_discharge_current_a);
    }

    // Hard legal ceiling guard for ELECTRIC_MOPED per Luật TTATGTĐB 2024
    if (p.vehicle_class == "ELECTRIC_MOPED") {
        p.legal_max_speed_kmh = std::min(p.legal_max_speed_kmh, 50);
        p.legal_max_power_w = std::min(p.legal_max_power_w, 4000);
    }

    profile_ = p;
    profile_sha256_valid_ = verify_file_sha256(profile_path, sha256_path);
    if (!profile_sha256_valid_) {
        ++tamper_events_;
        std::cerr << "[COMPLIANCE] WARNING: vehicle_profile.json SHA-256 verification FAILED!\n";
    }
    return true;
}

int ComplianceGuard::compute_display_speed_qcvn14(double actual_speed_kmh) const {
    if (actual_speed_kmh <= 0.0) {
        return 0;
    }
    const double scaled = actual_speed_kmh * profile_.qcvn_speed_bias_factor;
    int displayed = static_cast<int>(std::ceil(scaled - 1e-9));

    const int min_legal = static_cast<int>(std::ceil(actual_speed_kmh - 1e-9));
    const int max_legal = static_cast<int>(std::floor(1.1 * actual_speed_kmh + 4.0 + 1e-9));
    if (displayed < min_legal) {
        displayed = min_legal;
    }
    if (displayed > max_legal) {
        displayed = max_legal;
    }
    return displayed;
}

double ComplianceGuard::clamp_speed_kmh(double raw_speed_kmh) const {
    if (raw_speed_kmh < 0.0) {
        return 0.0;
    }
    const double legal_max = static_cast<double>(profile_.legal_max_speed_kmh);
    return std::min(raw_speed_kmh, legal_max);
}

int ComplianceGuard::clamp_power_w(int raw_power_w) const {
    const int max_pos = profile_.legal_max_power_w;
    const int max_neg = -profile_.legal_max_power_w;
    return std::clamp(raw_power_w, max_neg, max_pos);
}

bool ComplianceGuard::validate_speed_limit_override(double requested_limit_kmh) {
    if (requested_limit_kmh <= 0.0 ||
        requested_limit_kmh > static_cast<double>(profile_.legal_max_speed_kmh)) {
        ++tamper_events_;
        std::cerr << "[COMPLIANCE] LEGAL_LIMIT_VIOLATION: Rejected speed override "
                  << requested_limit_kmh << " km/h (class " << profile_.vehicle_class
                  << " ceiling: " << profile_.legal_max_speed_kmh << " km/h)\n";
        return false;
    }
    return true;
}

bool ComplianceGuard::is_motion_locked(double speed_kmh) const {
    return speed_kmh > profile_.motion_lock_speed_kmh;
}

SafetyEvaluation ComplianceGuard::evaluate_bms_safety(const BmsSafetyInput& input, bool ai_degraded) const {
    SafetyEvaluation eval{};

    // QCVN 31:2026/BXD critical safety thresholds
    if (input.pack_temp_c >= profile_.max_pack_temp_c ||
        (input.hw_fault_mask & BMS_FAULT_OVERHEAT) != 0U) {
        eval.critical_faults.emplace_back("BMS_OVERHEAT");
    }
    if (input.cell_delta_mv >= profile_.max_cell_delta_mv ||
        (input.hw_fault_mask & BMS_FAULT_CELL_IMBALANCE) != 0U) {
        eval.critical_faults.emplace_back("BMS_CELL_IMBALANCE");
    }
    if (input.pack_current_a > profile_.max_discharge_current_a ||
        (input.hw_fault_mask & BMS_FAULT_OVERCURRENT) != 0U) {
        eval.critical_faults.emplace_back("BMS_OVERCURRENT");
    }
    if (input.pack_voltage_v < profile_.min_pack_voltage_v ||
        (input.hw_fault_mask & BMS_FAULT_UNDERVOLTAGE) != 0U) {
        eval.critical_faults.emplace_back("BMS_UNDERVOLTAGE");
    }
    if (input.pack_voltage_v > profile_.max_pack_voltage_v ||
        (input.hw_fault_mask & BMS_FAULT_OVERVOLTAGE) != 0U) {
        eval.critical_faults.emplace_back("BMS_OVERVOLTAGE");
    }

    // Advisory / non-critical warnings
    if (input.soc_pct < 15.0) {
        eval.warnings.emplace_back("LOW_BATTERY");
    }
    if (input.pack_temp_c >= 48.0 && input.pack_temp_c < profile_.max_pack_temp_c) {
        eval.warnings.emplace_back("BMS_TEMP_HIGH");
    }
    if (!profile_sha256_valid_) {
        eval.warnings.emplace_back("PROFILE_SHA256_INVALID");
    }
    if (ai_degraded) {
        eval.warnings.emplace_back("AI_WATCHDOG_DEGRADED");
    }

    return eval;
}

} // namespace voltos
