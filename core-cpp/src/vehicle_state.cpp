#include "vehicle_state.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>

namespace voltos {

namespace {

double round1(double v) {
    return std::round(v * 10.0) / 10.0;
}

double round2(double v) {
    return std::round(v * 100.0) / 100.0;
}

bool contains_str(const std::vector<std::string>& vec, const std::string& val) {
    return std::find(vec.begin(), vec.end(), val) != vec.end();
}

} // namespace

VehicleState::VehicleState(ComplianceGuard& compliance, AuthManager& auth, Watchdog& watchdog)
    : compliance_(compliance),
      auth_(auth),
      watchdog_(watchdog),
      start_steady_ms_(Watchdog::now_steady_ms()) {
    initialize_from_config();
}

int64_t VehicleState::current_epoch_ms() {
    auto now = std::chrono::system_clock::now();
    return std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
}

std::string VehicleState::current_iso8601_utc() {
    auto now = std::chrono::system_clock::now();
    std::time_t tt = std::chrono::system_clock::to_time_t(now);
    std::tm utc_tm{};
    gmtime_r(&tt, &utc_tm);
    char buf[32];
    std::strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &utc_tm);
    return std::string(buf);
}

void VehicleState::initialize_from_config() {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto& prof = compliance_.profile();
    active_speed_limit_kmh_ = static_cast<double>(prof.legal_max_speed_kmh);

    VehicleRecord active_rec{};
    if (auth_.get_vehicle(prof.vehicle_id, active_rec)) {
        odometer_km_ = active_rec.warranty.initial_odo_km;
    }

    for (const auto& v : auth_.all_vehicles()) {
        if (privacy_by_vehicle_.find(v.vehicle_id) == privacy_by_vehicle_.end()) {
            privacy_by_vehicle_[v.vehicle_id] = PrivacySettings{};
        }
        if (navigation_by_vehicle_.find(v.vehicle_id) == navigation_by_vehicle_.end()) {
            navigation_by_vehicle_[v.vehicle_id] = NavigationState{};
        }
    }

    recompute_safety_and_state_locked();
}

std::vector<AlertEvent> VehicleState::recompute_safety_and_state_locked() {
    std::vector<AlertEvent> new_alerts;
    const auto& prof = compliance_.profile();

    // Enforce Luật 2024 speed & power ceilings
    actual_speed_kmh_ = compliance_.clamp_speed_kmh(actual_speed_kmh_);
    if (actual_speed_kmh_ > active_speed_limit_kmh_) {
        actual_speed_kmh_ = active_speed_limit_kmh_;
    }
    power_w_ = compliance_.clamp_power_w(power_w_);

    // QCVN 14:2024 positive speedometer bias
    display_speed_kmh_ = compliance_.compute_display_speed_qcvn14(actual_speed_kmh_);

    // Nghị định 168/2024 Motion Lock
    motion_locked_ = compliance_.is_motion_locked(actual_speed_kmh_);

    // Auto Night Mode (< 35% ambient lux)
    auto_night_mode_ = (ambient_lux_pct_ < 35U);

    // QCVN 31:2026 BMS critical thresholds
    BmsSafetyInput bms_in{};
    bms_in.soc_pct = soc_pct_;
    bms_in.pack_voltage_v = pack_voltage_v_;
    bms_in.pack_current_a = pack_current_a_;
    bms_in.pack_temp_c = pack_temp_c_;
    bms_in.cell_delta_mv = cell_delta_mv_;
    bms_in.hw_fault_mask = hw_fault_mask_;

    WatchdogStatus wd = watchdog_.evaluate();
    SafetyEvaluation eval = compliance_.evaluate_bms_safety(bms_in, wd.fallback_active);
    critical_faults_ = std::move(eval.critical_faults);
    warnings_ = std::move(eval.warnings);

    // Detect newly triggered critical faults for immediate Mobile WS alert push
    const int64_t ts = current_epoch_ms();
    for (const auto& code : critical_faults_) {
        if (!contains_str(prev_critical_faults_, code)) {
            new_alerts.push_back(AlertEvent{prof.vehicle_id, "CRITICAL", code, ts});
        }
    }
    if (theft_alarm_ && !prev_theft_alarm_) {
        new_alerts.push_back(AlertEvent{prof.vehicle_id, "CRITICAL", "THEFT_ALARM", ts});
    }
    prev_critical_faults_ = critical_faults_;
    prev_theft_alarm_ = theft_alarm_;

    // Power derating under critical fault
    if (!critical_faults_.empty() && power_w_ > 500) {
        power_w_ = 500;
    }

    // Operational State Machine (Section 1.4 of 04_FLOWS_AND_PROTOCOLS.md)
    if (!critical_faults_.empty()) {
        state_ = "CRITICAL_FAULT";
    } else if (theft_alarm_) {
        state_ = "THEFT_ALARM";
    } else if (locked_) {
        state_ = "LOCKED";
    } else if (!kickstand_down_ && actual_speed_kmh_ > 5.0) {
        state_ = "DRIVING";
    } else {
        state_ = "PARKED";
    }

    return new_alerts;
}

std::vector<AlertEvent> VehicleState::apply_can_frame(const struct can_frame& frame) {
    DecodedCanFrame decoded{};
    if (!decode_can_frame(frame, decoded)) {
        return {};
    }

    std::lock_guard<std::mutex> lock(mutex_);
    switch (decoded.type) {
        case CanFrameType::VCU_MOTOR:
            actual_speed_kmh_ = decoded.vcu_motor.speed_kmh;
            power_w_          = decoded.vcu_motor.power_w;
            ride_mode_        = decoded.vcu_motor.ride_mode;
            throttle_pct_     = decoded.vcu_motor.throttle_pct;
            motor_temp_c_     = decoded.vcu_motor.motor_temp_c;
            break;
        case CanFrameType::CONTROLS_ODO:
            left_turn_       = decoded.controls_odo.left_turn;
            right_turn_      = decoded.controls_odo.right_turn;
            high_beam_       = decoded.controls_odo.high_beam;
            ready_           = decoded.controls_odo.ready;
            kickstand_down_  = decoded.controls_odo.kickstand_down;
            brake_active_    = decoded.controls_odo.brake_active;
            charging_        = decoded.controls_odo.charging;
            odometer_km_     = decoded.controls_odo.odometer_km;
            trip_km_         = decoded.controls_odo.trip_km;
            ambient_lux_pct_ = decoded.controls_odo.ambient_lux_pct;
            break;
        case CanFrameType::BMS_PACK:
            soc_pct_        = decoded.bms_pack.soc_pct;
            pack_voltage_v_ = decoded.bms_pack.pack_voltage_v;
            pack_current_a_ = decoded.bms_pack.pack_current_a;
            pack_temp_c_    = decoded.bms_pack.pack_temp_c;
            break;
        case CanFrameType::BMS_HEALTH:
            soh_pct_       = decoded.bms_health.soh_pct;
            cell_delta_mv_ = decoded.bms_health.cell_delta_mv;
            cycle_count_   = decoded.bms_health.cycle_count;
            hw_fault_mask_ = decoded.bms_health.hw_fault_mask;
            load_kg_       = decoded.bms_health.load_kg;
            break;
        case CanFrameType::SECURITY_IMU:
            imu_vibration_level_ = decoded.security_imu.imu_vibration_level;
            tilt_angle_deg_      = decoded.security_imu.tilt_angle_deg;
            if (locked_ && imu_vibration_level_ >= 70U) {
                theft_alarm_ = true;
            }
            break;
        case CanFrameType::INVALID:
            return {};
    }

    return recompute_safety_and_state_locked();
}

void VehicleState::apply_ai_update(const AiUpdate& update, int64_t now_steady_ms) {
    watchdog_.record_heartbeat(now_steady_ms);
    std::lock_guard<std::mutex> lock(mutex_);
    last_ai_ = update;
    has_ai_data_ = true;
    recompute_safety_and_state_locked();
}

CommandResult VehicleState::execute_command(const std::string& vehicle_id,
                                            const std::string& command,
                                            const JsonValue& value) {
    std::lock_guard<std::mutex> lock(mutex_);
    CommandResult res{};
    res.body = JsonValue::make_object();

    if (command == "LOCK") {
        if (actual_speed_kmh_ > 0.0 || display_speed_kmh_ > 0) {
            res.http_status = 409;
            res.body["error"] = "VEHICLE_IN_MOTION";
            res.body["message"] = "Cannot lock vehicle while speed > 0 km/h";
            return res;
        }
        locked_ = true;
        ready_ = false;
        recompute_safety_and_state_locked();
        res.http_status = 200;
        res.body["status"] = "APPLIED";
        res.body["vehicle_id"] = vehicle_id;
        res.body["command"] = command;
        res.body["locked"] = true;
        res.body["state"] = state_;
        return res;
    }

    if (command == "UNLOCK") {
        locked_ = false;
        theft_alarm_ = false;
        ready_ = true;
        recompute_safety_and_state_locked();
        res.http_status = 200;
        res.body["status"] = "APPLIED";
        res.body["vehicle_id"] = vehicle_id;
        res.body["command"] = command;
        res.body["locked"] = false;
        res.body["theft_alarm"] = false;
        res.body["state"] = state_;
        return res;
    }

    if (command == "CLEAR_THEFT_ALARM") {
        theft_alarm_ = false;
        imu_vibration_level_ = 0;
        recompute_safety_and_state_locked();
        res.http_status = 200;
        res.body["status"] = "APPLIED";
        res.body["vehicle_id"] = vehicle_id;
        res.body["command"] = command;
        res.body["theft_alarm"] = false;
        res.body["state"] = state_;
        return res;
    }

    if (command == "SET_MODE") {
        std::string mode_str = value.as_string();
        if (mode_str != "ECO" && mode_str != "NORMAL" && mode_str != "SPORT") {
            res.http_status = 400;
            res.body["error"] = "INVALID_RIDE_MODE";
            return res;
        }
        ride_mode_ = ride_mode_from_string(mode_str);
        recompute_safety_and_state_locked();
        res.http_status = 200;
        res.body["status"] = "APPLIED";
        res.body["vehicle_id"] = vehicle_id;
        res.body["command"] = command;
        res.body["ride_mode"] = ride_mode_to_string(ride_mode_);
        return res;
    }

    if (command == "OVERRIDE_SPEED_LIMIT") {
        if (!value.is_number()) {
            res.http_status = 400;
            res.body["error"] = "INVALID_SPEED_LIMIT";
            return res;
        }
        const double requested = value.as_double();
        if (!compliance_.validate_speed_limit_override(requested)) {
            res.http_status = 403;
            res.body["error"] = "LEGAL_LIMIT_VIOLATION";
            res.body["vehicle_class"] = compliance_.profile().vehicle_class;
            res.body["legal_max_speed_kmh"] = compliance_.profile().legal_max_speed_kmh;
            return res;
        }
        active_speed_limit_kmh_ = requested;
        recompute_safety_and_state_locked();
        res.http_status = 200;
        res.body["status"] = "APPLIED";
        res.body["vehicle_id"] = vehicle_id;
        res.body["command"] = command;
        res.body["speed_limit_kmh"] = active_speed_limit_kmh_;
        return res;
    }

    res.http_status = 400;
    res.body["error"] = "UNKNOWN_COMMAND";
    return res;
}

JsonValue VehicleState::navigation_to_json_locked(const NavigationState& nav) const {
    JsonValue obj = JsonValue::make_object();
    obj["active"]          = nav.active;
    obj["provider"]        = nav.provider;
    obj["destination"]     = nav.destination;
    obj["maneuver"]        = nav.maneuver;
    obj["distance_m"]      = nav.distance_m;
    obj["street_name"]     = nav.street_name;
    obj["eta_min"]         = nav.eta_min;
    obj["remaining_km"]    = round1(nav.remaining_km);
    obj["in_lez_zone"]     = nav.in_lez_zone;
    obj["nearest_station"] = nav.nearest_station;
    return obj;
}

JsonValue VehicleState::update_navigation(const std::string& vehicle_id, const JsonValue& req) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto& nav = navigation_by_vehicle_[vehicle_id];
    if (req.has("active"))          nav.active          = req.get("active").as_bool(nav.active);
    if (req.has("provider"))        nav.provider        = req.get("provider").as_string_or(nav.provider);
    if (req.has("destination"))     nav.destination     = req.get("destination").as_string_or(nav.destination);
    if (req.has("maneuver"))        nav.maneuver        = req.get("maneuver").as_string_or(nav.maneuver);
    if (req.has("distance_m"))      nav.distance_m      = static_cast<int>(req.get("distance_m").as_int(nav.distance_m));
    if (req.has("street_name"))     nav.street_name     = req.get("street_name").as_string_or(nav.street_name);
    if (req.has("eta_min"))         nav.eta_min         = static_cast<int>(req.get("eta_min").as_int(nav.eta_min));
    if (req.has("remaining_km"))    nav.remaining_km    = req.get("remaining_km").as_double(nav.remaining_km);
    if (req.has("in_lez_zone"))     nav.in_lez_zone     = req.get("in_lez_zone").as_bool(nav.in_lez_zone);
    if (req.has("nearest_station")) nav.nearest_station = req.get("nearest_station").as_string_or(nav.nearest_station);

    JsonValue out = JsonValue::make_object();
    out["status"] = "UPDATED";
    out["vehicle_id"] = vehicle_id;
    out["navigation"] = navigation_to_json_locked(nav);
    return out;
}

JsonValue VehicleState::get_warranty_json(const std::string& vehicle_id) const {
    VehicleRecord rec{};
    auth_.get_vehicle(vehicle_id, rec);

    std::lock_guard<std::mutex> lock(mutex_);
    const double current_odo = (vehicle_id == compliance_.profile().vehicle_id)
                                   ? odometer_km_
                                   : rec.warranty.initial_odo_km;

    JsonValue out = JsonValue::make_object();
    out["vehicle_id"]             = rec.vehicle_id;
    out["vin"]                    = rec.vin;
    out["model_name"]             = rec.model_name;
    out["vehicle_class"]          = rec.vehicle_class;
    out["owner_name"]             = rec.owner_name;
    out["frame_no"]               = rec.warranty.frame_no;
    out["motor_no"]               = rec.warranty.motor_no;
    out["battery_serial"]         = rec.warranty.battery_serial;
    out["purchase_date"]          = rec.warranty.purchase_date;
    out["vehicle_warranty_until"] = rec.warranty.vehicle_warranty_until;
    out["battery_warranty_until"] = rec.warranty.battery_warranty_until;
    out["odo_km"]                 = round1(current_odo);

    // ODO maintenance milestones (1,000 / 5,000 / 10,000 km)
    JsonValue milestones = JsonValue::make_array();
    const int kMilestones[] = {1000, 5000, 10000};
    const char* kMilestoneDesc[] = {
        "First Break-in Inspection, Brake & BMS Cell Balance",
        "Intermediate Drivetrain, Tire & Thermal Check",
        "Major 10,000 km LFP Battery SOH & Suspension Service"
    };
    for (int i = 0; i < 3; ++i) {
        JsonValue m = JsonValue::make_object();
        m["target_odo_km"] = kMilestones[i];
        m["title"] = kMilestoneDesc[i];
        if (current_odo >= static_cast<double>(kMilestones[i])) {
            m["status"] = "COMPLETED";
            m["remaining_km"] = 0.0;
        } else {
            m["status"] = "UPCOMING";
            m["remaining_km"] = round1(static_cast<double>(kMilestones[i]) - current_odo);
        }
        milestones.push_back(std::move(m));
    }
    out["maintenance_milestones"] = std::move(milestones);

    JsonValue history = JsonValue::make_array();
    for (const auto& sr : rec.warranty.service_history) {
        JsonValue item = JsonValue::make_object();
        item["date"]           = sr.date;
        item["odo_km"]         = round1(sr.odo_km);
        item["service_center"] = sr.service_center;
        item["summary"]        = sr.summary;
        item["technician"]     = sr.technician;
        history.push_back(std::move(item));
    }
    out["service_history"] = std::move(history);

    JsonValue claims = JsonValue::make_array();
    auto cit = claims_by_vehicle_.find(vehicle_id);
    if (cit != claims_by_vehicle_.end()) {
        for (const auto& c : cit->second) {
            JsonValue item = JsonValue::make_object();
            item["claim_id"]    = c.claim_id;
            item["vehicle_id"]  = c.vehicle_id;
            item["category"]    = c.category;
            item["description"] = c.description;
            item["status"]      = c.status;
            item["created_at"]  = c.created_at;
            claims.push_back(std::move(item));
        }
    }
    out["claims"] = std::move(claims);
    return out;
}

CommandResult VehicleState::submit_warranty_claim(const std::string& vehicle_id,
                                                  const std::string& category,
                                                  const std::string& description) {
    CommandResult res{};
    res.body = JsonValue::make_object();

    if (category != "BATTERY" && category != "MOTOR" &&
        category != "ELECTRONICS" && category != "ROADSIDE_RESCUE") {
        res.http_status = 400;
        res.body["error"] = "INVALID_CLAIM_CATEGORY";
        return res;
    }
    if (description.empty()) {
        res.http_status = 400;
        res.body["error"] = "DESCRIPTION_REQUIRED";
        return res;
    }

    std::lock_guard<std::mutex> lock(mutex_);
    char id_buf[32];
    std::snprintf(id_buf, sizeof(id_buf), "CLM-2027-%04llu",
                  static_cast<unsigned long long>(claim_counter_++));

    WarrantyClaim claim{};
    claim.claim_id    = id_buf;
    claim.vehicle_id  = vehicle_id;
    claim.category    = category;
    claim.description = description;
    claim.status      = "SUBMITTED";
    claim.created_at  = current_iso8601_utc();

    claims_by_vehicle_[vehicle_id].push_back(claim);

    res.http_status = 201;
    res.body["claim_id"]    = claim.claim_id;
    res.body["vehicle_id"]  = claim.vehicle_id;
    res.body["category"]    = claim.category;
    res.body["description"] = claim.description;
    res.body["status"]      = claim.status;
    res.body["created_at"]  = claim.created_at;
    return res;
}

JsonValue VehicleState::privacy_to_json_locked(const std::string& vehicle_id, const PrivacySettings& p) const {
    JsonValue out = JsonValue::make_object();
    out["vehicle_id"]                 = vehicle_id;
    out["gps_history_enabled"]        = p.gps_history_enabled;
    out["cloud_telemetry_enabled"]    = p.cloud_telemetry_enabled;
    out["diagnostic_sharing_enabled"] = p.diagnostic_sharing_enabled;
    out["offline_ai_only"]            = true; // PDPL 2025 invariant
    return out;
}

JsonValue VehicleState::get_privacy_json(const std::string& vehicle_id) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = privacy_by_vehicle_.find(vehicle_id);
    PrivacySettings p = (it != privacy_by_vehicle_.end()) ? it->second : PrivacySettings{};
    return privacy_to_json_locked(vehicle_id, p);
}

JsonValue VehicleState::update_privacy(const std::string& vehicle_id, const JsonValue& req) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto& p = privacy_by_vehicle_[vehicle_id];
    if (req.has("gps_history_enabled")) {
        p.gps_history_enabled = req.get("gps_history_enabled").as_bool(p.gps_history_enabled);
    }
    if (req.has("cloud_telemetry_enabled")) {
        p.cloud_telemetry_enabled = req.get("cloud_telemetry_enabled").as_bool(p.cloud_telemetry_enabled);
    }
    if (req.has("diagnostic_sharing_enabled")) {
        p.diagnostic_sharing_enabled = req.get("diagnostic_sharing_enabled").as_bool(p.diagnostic_sharing_enabled);
    }
    p.offline_ai_only = true;
    return privacy_to_json_locked(vehicle_id, p);
}

std::vector<AlertEvent> VehicleState::apply_sim_control(const JsonValue& req) {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto& prof = compliance_.profile();

    if (req.has("ride_mode") && req.get("ride_mode").is_string()) {
        ride_mode_ = ride_mode_from_string(req.get("ride_mode").as_string());
    }
    if (req.has("left_turn"))       left_turn_       = req.get("left_turn").as_bool(left_turn_);
    if (req.has("right_turn"))      right_turn_      = req.get("right_turn").as_bool(right_turn_);
    if (req.has("high_beam"))       high_beam_       = req.get("high_beam").as_bool(high_beam_);
    if (req.has("kickstand_down"))  kickstand_down_  = req.get("kickstand_down").as_bool(kickstand_down_);
    if (req.has("charging"))        charging_        = req.get("charging").as_bool(charging_);
    if (req.has("ambient_lux_pct")) {
        int lux = static_cast<int>(req.get("ambient_lux_pct").as_int(ambient_lux_pct_));
        ambient_lux_pct_ = static_cast<uint8_t>(std::clamp(lux, 0, 100));
    }
    if (req.has("soc_pct")) {
        soc_pct_ = std::clamp(req.get("soc_pct").as_double(soc_pct_), 0.0, 100.0);
    }
    if (req.has("brake_active")) {
        brake_active_ = req.get("brake_active").as_bool(brake_active_);
    }

    if (req.has("throttle_pct")) {
        int thr = static_cast<int>(req.get("throttle_pct").as_int(throttle_pct_));
        throttle_pct_ = static_cast<uint8_t>(std::clamp(thr, 0, 100));
        if (!kickstand_down_ && !locked_) {
            double mode_scale = (ride_mode_ == RideMode::ECO) ? 0.72
                                : (ride_mode_ == RideMode::SPORT) ? 1.00 : 0.88;
            actual_speed_kmh_ = (static_cast<double>(throttle_pct_) / 100.0) *
                                static_cast<double>(prof.legal_max_speed_kmh) * mode_scale;
            power_w_ = static_cast<int>(
                (static_cast<double>(throttle_pct_) / 100.0) *
                static_cast<double>(prof.legal_max_power_w) * mode_scale);
            pack_current_a_ = (pack_voltage_v_ > 1.0) ? (static_cast<double>(power_w_) / pack_voltage_v_) : 0.0;
        }
    }

    if (req.has("speed_kmh")) {
        actual_speed_kmh_ = req.get("speed_kmh").as_double(actual_speed_kmh_);
    }

    if (brake_active_) {
        if (actual_speed_kmh_ > 2.0) {
            power_w_ = -650; // Regenerative braking
            pack_current_a_ = -10.5;
        } else {
            actual_speed_kmh_ = 0.0;
            power_w_ = 0;
            pack_current_a_ = 0.0;
        }
    }

    if (kickstand_down_) {
        actual_speed_kmh_ = 0.0;
        power_w_ = 0;
        throttle_pct_ = 0;
    }

    if (req.has("fault") && req.get("fault").is_string()) {
        const std::string fault = req.get("fault").as_string();
        if (fault == "NONE") {
            pack_temp_c_ = 33.5;
            cell_delta_mv_ = 22;
            pack_current_a_ = (pack_voltage_v_ > 1.0) ? (static_cast<double>(power_w_) / pack_voltage_v_) : 0.0;
            pack_voltage_v_ = 61.8;
            hw_fault_mask_ = 0;
            theft_alarm_ = false;
            imu_vibration_level_ = 0;
        } else if (fault == "OVERHEAT") {
            pack_temp_c_ = 62.0;
            hw_fault_mask_ |= BMS_FAULT_OVERHEAT;
        } else if (fault == "CELL_IMBALANCE") {
            cell_delta_mv_ = 360;
            hw_fault_mask_ |= BMS_FAULT_CELL_IMBALANCE;
        } else if (fault == "OVERCURRENT") {
            pack_current_a_ = 135.0;
            hw_fault_mask_ |= BMS_FAULT_OVERCURRENT;
        } else if (fault == "UNDERVOLTAGE") {
            pack_voltage_v_ = 40.5;
            hw_fault_mask_ |= BMS_FAULT_UNDERVOLTAGE;
        } else if (fault == "OVERVOLTAGE") {
            pack_voltage_v_ = 69.0;
            hw_fault_mask_ |= BMS_FAULT_OVERVOLTAGE;
        } else if (fault == "THEFT_VIBRATION") {
            locked_ = true;
            actual_speed_kmh_ = 0.0;
            power_w_ = 0;
            imu_vibration_level_ = 85;
            theft_alarm_ = true;
        }
    }

    return recompute_safety_and_state_locked();
}

void VehicleState::set_mobile_ws_connected(const std::string& vehicle_id, bool connected) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (connected) {
        mobile_ws_counts_[vehicle_id] += 1;
    } else {
        auto it = mobile_ws_counts_.find(vehicle_id);
        if (it != mobile_ws_counts_.end() && it->second > 0) {
            it->second -= 1;
        }
    }
}

std::string VehicleState::operational_state() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return state_;
}

JsonValue VehicleState::to_telemetry_json(int64_t now_steady_ms) const {
    const WatchdogStatus wd = watchdog_.evaluate(now_steady_ms);
    const auto& prof = compliance_.profile();

    std::lock_guard<std::mutex> lock(mutex_);

    const double linear_range = Watchdog::compute_linear_range_km(soc_pct_, prof.nominal_range_km, ride_mode_);
    const double dynamic_range = (wd.fallback_active || !has_ai_data_)
                                     ? linear_range
                                     : round1(last_ai_.dynamic_range_km);

    // Re-evaluate warnings with current watchdog fallback status
    BmsSafetyInput bms_in{};
    bms_in.soc_pct = soc_pct_;
    bms_in.pack_voltage_v = pack_voltage_v_;
    bms_in.pack_current_a = pack_current_a_;
    bms_in.pack_temp_c = pack_temp_c_;
    bms_in.cell_delta_mv = cell_delta_mv_;
    bms_in.hw_fault_mask = hw_fault_mask_;
    SafetyEvaluation eval = compliance_.evaluate_bms_safety(bms_in, wd.fallback_active);

    JsonValue root = JsonValue::make_object();
    root["timestamp_ms"]  = current_epoch_ms();
    root["vehicle_id"]    = prof.vehicle_id;
    root["vin"]           = prof.vin;
    root["model_name"]    = prof.model_name;
    root["vehicle_class"] = prof.vehicle_class;
    root["state"]         = state_;

    // compliance
    JsonValue comp = JsonValue::make_object();
    comp["profile_sha256_valid"]    = compliance_.is_profile_sha256_valid();
    comp["legal_max_speed_kmh"]     = prof.legal_max_speed_kmh;
    comp["legal_max_power_w"]       = prof.legal_max_power_w;
    comp["qcvn_speed_bias_applied"] = true;
    comp["motion_locked"]           = motion_locked_;
    root["compliance"] = std::move(comp);

    // vcu
    JsonValue indicators = JsonValue::make_object();
    indicators["left_turn"]      = left_turn_;
    indicators["right_turn"]     = right_turn_;
    indicators["high_beam"]      = high_beam_;
    indicators["ready"]          = ready_;
    indicators["kickstand_down"] = kickstand_down_;
    indicators["brake_active"]   = brake_active_;
    indicators["charging"]       = charging_;

    JsonValue vcu = JsonValue::make_object();
    vcu["actual_speed_kmh"]  = round1(actual_speed_kmh_);
    vcu["display_speed_kmh"] = display_speed_kmh_;
    vcu["power_w"]           = power_w_;
    vcu["ride_mode"]         = ride_mode_to_string(ride_mode_);
    vcu["throttle_pct"]      = static_cast<int>(throttle_pct_);
    vcu["motor_temp_c"]      = round1(motor_temp_c_);
    vcu["odometer_km"]       = round1(odometer_km_);
    vcu["trip_km"]           = round1(trip_km_);
    vcu["ambient_lux_pct"]   = static_cast<int>(ambient_lux_pct_);
    vcu["auto_night_mode"]   = auto_night_mode_;
    vcu["indicators"]        = std::move(indicators);
    root["vcu"] = std::move(vcu);

    // bms
    JsonValue bms = JsonValue::make_object();
    bms["soc_pct"]        = round1(soc_pct_);
    bms["soh_pct"]        = round1(soh_pct_);
    bms["pack_voltage_v"] = round1(pack_voltage_v_);
    bms["pack_current_a"] = round1(pack_current_a_);
    bms["pack_temp_c"]    = round1(pack_temp_c_);
    bms["cell_delta_mv"]  = static_cast<int>(cell_delta_mv_);
    bms["cycle_count"]    = static_cast<int>(cycle_count_);
    root["bms"] = std::move(bms);

    // safety
    JsonValue crit_arr = JsonValue::make_array();
    for (const auto& f : eval.critical_faults) {
        crit_arr.push_back(f);
    }
    JsonValue warn_arr = JsonValue::make_array();
    for (const auto& w : eval.warnings) {
        warn_arr.push_back(w);
    }
    JsonValue safety = JsonValue::make_object();
    safety["critical_faults"] = std::move(crit_arr);
    safety["warnings"]        = std::move(warn_arr);
    safety["theft_alarm"]     = theft_alarm_;
    safety["locked"]          = locked_;
    root["safety"] = std::move(safety);

    // ai
    JsonValue ai = JsonValue::make_object();
    ai["status"]               = wd.ai_status;
    ai["fallback_active"]      = wd.fallback_active;
    ai["dynamic_range_km"]     = dynamic_range;
    ai["linear_range_km"]      = linear_range;
    ai["wh_per_km"]            = round1(has_ai_data_ ? last_ai_.wh_per_km : 28.0);
    ai["anomaly_score"]        = round2(wd.fallback_active ? 0.0 : last_ai_.anomaly_score);
    ai["bms_ai_status"]        = (wd.fallback_active || !has_ai_data_) ? std::string("NORMAL") : last_ai_.bms_ai_status;
    ai["inference_latency_ms"] = round2(wd.fallback_active ? 0.0 : last_ai_.inference_latency_ms);
    root["ai"] = std::move(ai);

    // navigation
    auto nav_it = navigation_by_vehicle_.find(prof.vehicle_id);
    NavigationState nav = (nav_it != navigation_by_vehicle_.end()) ? nav_it->second : NavigationState{};
    root["navigation"] = navigation_to_json_locked(nav);

    // paired_app_connected
    auto ws_it = mobile_ws_counts_.find(prof.vehicle_id);
    const bool ws_connected = (ws_it != mobile_ws_counts_.end() && ws_it->second > 0);
    root["paired_app_connected"] = ws_connected || auth_.has_active_session(prof.vehicle_id);

    return root;
}

JsonValue VehicleState::to_health_json(int64_t now_steady_ms) const {
    const int64_t now = (now_steady_ms == 0) ? Watchdog::now_steady_ms() : now_steady_ms;
    const WatchdogStatus wd = watchdog_.evaluate(now);
    const auto& prof = compliance_.profile();

    JsonValue out = JsonValue::make_object();
    out["status"]              = "OK";
    out["vehicle_id"]          = prof.vehicle_id;
    out["compliance_verified"] = compliance_.is_profile_sha256_valid();
    out["ai_status"]           = wd.ai_status;
    out["uptime_sec"]          = std::max<int64_t>(0, (now - start_steady_ms_) / 1000);
    return out;
}

} // namespace voltos
