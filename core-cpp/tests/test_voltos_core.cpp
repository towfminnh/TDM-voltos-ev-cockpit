#include "auth_manager.hpp"
#include "can_protocol.hpp"
#include "can_transport.hpp"
#include "compliance_guard.hpp"
#include "http_ws_server.hpp"
#include "json_util.hpp"
#include "vehicle_state.hpp"
#include "watchdog.hpp"

#include <arpa/inet.h>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <netinet/in.h>
#include <sstream>
#include <stdexcept>
#include <string>
#include <sys/socket.h>
#include <thread>
#include <unistd.h>
#include <vector>

#ifndef VOLTOS_CONFIG_DIR
#define VOLTOS_CONFIG_DIR "../config"
#endif

namespace {

int g_passed = 0;
int g_failed = 0;

void expect_true(bool cond, const std::string& expr, int line) {
    if (!cond) {
        std::ostringstream oss;
        oss << "Assertion failed at line " << line << ": " << expr;
        throw std::runtime_error(oss.str());
    }
}

#define CHECK(expr) expect_true(static_cast<bool>(expr), #expr, __LINE__)

void run_test(const std::string& id, const std::string& name, const std::function<void()>& fn) {
    try {
        fn();
        ++g_passed;
        std::cout << "[PASS] " << id << " — " << name << "\n";
    } catch (const std::exception& ex) {
        ++g_failed;
        std::cerr << "[FAIL] " << id << " — " << name << ": " << ex.what() << "\n";
    }
}

std::string config_path(const std::string& filename) {
    return std::string(VOLTOS_CONFIG_DIR) + "/" + filename;
}

voltos::HttpRequest make_req(const std::string& method,
                             const std::string& path,
                             const std::string& body = "",
                             const std::string& bearer = "") {
    voltos::HttpRequest r{};
    r.method = method;
    r.path = path;
    r.body = body;
    if (!bearer.empty()) {
        r.headers["authorization"] = "Bearer " + bearer;
    }
    return r;
}

int connect_local_tcp(uint16_t port) {
    int fd = ::socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return -1;
    struct sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    ::inet_pton(AF_INET, "127.0.0.1", &addr.sin_addr);
    if (::connect(fd, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) < 0) {
        ::close(fd);
        return -1;
    }
    struct timeval tv{};
    tv.tv_sec = 2;
    tv.tv_usec = 0;
    ::setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    return fd;
}

// Performs a minimal client WebSocket handshake and reads the first frame from the server
struct WsFirstFrame {
    bool handshake_101 = false;
    uint8_t opcode = 0;
    uint16_t close_code = 0;
    std::string payload;
};

WsFirstFrame ws_connect_and_read_first(uint16_t port, const std::string& target) {
    WsFirstFrame result{};
    int fd = connect_local_tcp(port);
    CHECK(fd >= 0);

    std::ostringstream req;
    req << "GET " << target << " HTTP/1.1\r\n"
        << "Host: 127.0.0.1:" << port << "\r\n"
        << "Upgrade: websocket\r\n"
        << "Connection: Upgrade\r\n"
        << "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
        << "Sec-WebSocket-Version: 13\r\n\r\n";
    const std::string req_str = req.str();
    ssize_t sent = ::send(fd, req_str.data(), req_str.size(), 0);
    CHECK(sent == static_cast<ssize_t>(req_str.size()));

    std::string buf;
    char tmp[4096];
    size_t hdr_end = std::string::npos;
    while (hdr_end == std::string::npos) {
        ssize_t n = ::recv(fd, tmp, sizeof(tmp), 0);
        if (n <= 0) break;
        buf.append(tmp, static_cast<size_t>(n));
        hdr_end = buf.find("\r\n\r\n");
    }
    CHECK(hdr_end != std::string::npos);

    const std::string headers = buf.substr(0, hdr_end);
    result.handshake_101 = (headers.find("101 Switching Protocols") != std::string::npos);

    std::string frame_bytes = buf.substr(hdr_end + 4);
    while (frame_bytes.size() < 2) {
        ssize_t n = ::recv(fd, tmp, sizeof(tmp), 0);
        if (n <= 0) break;
        frame_bytes.append(tmp, static_cast<size_t>(n));
    }

    if (frame_bytes.size() >= 2) {
        result.opcode = static_cast<uint8_t>(frame_bytes[0]) & 0x0FU;
        uint64_t plen = static_cast<uint8_t>(frame_bytes[1]) & 0x7FU;
        size_t offset = 2;
        if (plen == 126) {
            while (frame_bytes.size() < 4) {
                ssize_t n = ::recv(fd, tmp, sizeof(tmp), 0);
                if (n <= 0) break;
                frame_bytes.append(tmp, static_cast<size_t>(n));
            }
            plen = (static_cast<uint64_t>(static_cast<uint8_t>(frame_bytes[2])) << 8U) |
                   static_cast<uint64_t>(static_cast<uint8_t>(frame_bytes[3]));
            offset = 4;
        }
        while (frame_bytes.size() < offset + plen) {
            ssize_t n = ::recv(fd, tmp, sizeof(tmp), 0);
            if (n <= 0) break;
            frame_bytes.append(tmp, static_cast<size_t>(n));
        }
        if (frame_bytes.size() >= offset + plen) {
            result.payload = frame_bytes.substr(offset, static_cast<size_t>(plen));
            if (result.opcode == 0x08U && result.payload.size() >= 2) {
                result.close_code = static_cast<uint16_t>(
                    (static_cast<uint16_t>(static_cast<uint8_t>(result.payload[0])) << 8U) |
                    static_cast<uint16_t>(static_cast<uint8_t>(result.payload[1])));
            }
        }
    }

    ::close(fd);
    return result;
}

} // namespace

int main() {
    using namespace voltos;

    // =========================================================================
    // Category 1: Vehicle-ID Authentication & Access Control (TC-AUTH-01..08)
    // =========================================================================

    run_test("TC-AUTH-01", "Valid login with AVES-VN-2027-0001 + PIN 202701", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto resp = srv.route_http_request(make_req(
            "POST", "/api/v1/auth/login",
            R"({"vehicle_id":"AVES-VN-2027-0001","pin":"202701"})"));
        CHECK(resp.status == 200);
        JsonValue body;
        CHECK(JsonValue::parse(resp.body, body));
        CHECK(!body.get("token").as_string().empty());
        CHECK(body.get("vehicle_id").as_string() == "AVES-VN-2027-0001");
        CHECK(body.get("vin").as_string() == "RLVAV2027HN000001");
        CHECK(body.get("owner_name").as_string() == "Nguyễn Minh Anh");
    });

    run_test("TC-AUTH-02", "Invalid PIN for existing Vehicle ID decrements attempts_remaining", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto r1 = srv.route_http_request(make_req(
            "POST", "/api/v1/auth/login",
            R"({"vehicle_id":"AVES-VN-2027-0001","pin":"000000"})"));
        CHECK(r1.status == 401);
        JsonValue j1;
        CHECK(JsonValue::parse(r1.body, j1));
        CHECK(j1.get("error").as_string() == "INVALID_CREDENTIALS");
        CHECK(j1.get("attempts_remaining").as_int() == 4);

        auto r2 = srv.route_http_request(make_req(
            "POST", "/api/v1/auth/login",
            R"({"vehicle_id":"AVES-VN-2027-0001","pin":"111111"})"));
        CHECK(r2.status == 401);
        JsonValue j2;
        CHECK(JsonValue::parse(r2.body, j2));
        CHECK(j2.get("attempts_remaining").as_int() == 3);
    });

    run_test("TC-AUTH-03", "Non-existent Vehicle ID (AVES-FAKE-9999) returns 401", []() {
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        auto lr = auth.login("AVES-FAKE-9999", "202701");
        CHECK(lr.http_status == 401);
        CHECK(lr.error == "INVALID_CREDENTIALS");
    });

    run_test("TC-AUTH-04", "Brute-force lockout (5 consecutive wrong PINs) returns 429 ACCOUNT_LOCKED", []() {
        AuthManager auth(5, 30, 86400);
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        const int64_t t0 = 1798600000;

        for (int i = 1; i <= 4; ++i) {
            auto r = auth.login("AVES-VN-2027-0001", "999999", t0);
            CHECK(r.http_status == 401);
            CHECK(r.attempts_remaining == 5 - i);
        }
        // 5th consecutive wrong PIN locks account immediately -> 429
        auto r5 = auth.login("AVES-VN-2027-0001", "999999", t0);
        CHECK(r5.http_status == 429);
        CHECK(r5.error == "ACCOUNT_LOCKED");
        CHECK(r5.retry_after_sec > 0);

        // 6th attempt even with correct PIN during lockout -> still 429
        auto r6 = auth.login("AVES-VN-2027-0001", "202701", t0 + 10);
        CHECK(r6.http_status == 429);
        CHECK(r6.retry_after_sec == 20);

        // After 30s lockout expires -> valid PIN succeeds
        auto r7 = auth.login("AVES-VN-2027-0001", "202701", t0 + 31);
        CHECK(r7.http_status == 200);
    });

    run_test("TC-AUTH-05", "Cross-vehicle access attempt returns 403 VEHICLE_SCOPE_MISMATCH", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto login = auth.login("AVES-VN-2027-0001", "202701");
        CHECK(login.http_status == 200);

        // Try command on vehicle 0002 with token of 0001
        auto cmd_resp = srv.route_http_request(make_req(
            "POST", "/api/v1/vehicle/command",
            R"({"vehicle_id":"AVES-VN-2027-0002","command":"LOCK"})",
            login.token));
        CHECK(cmd_resp.status == 403);
        JsonValue jcmd;
        CHECK(JsonValue::parse(cmd_resp.body, jcmd));
        CHECK(jcmd.get("error").as_string() == "VEHICLE_SCOPE_MISMATCH");

        // Try TBT nav on vehicle 0002 with token of 0001
        auto nav_resp = srv.route_http_request(make_req(
            "POST", "/api/v1/navigation/tbt",
            R"({"vehicle_id":"AVES-VN-2027-0002","active":true,"destination":"Hoan Kiem"})",
            login.token));
        CHECK(nav_resp.status == 403);
    });

    run_test("TC-AUTH-06", "Tampered HMAC token signature or missing Authorization header returns 401", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto login = auth.login("AVES-VN-2027-0001", "202701");
        CHECK(login.http_status == 200);

        std::string tampered = login.token;
        tampered.back() = (tampered.back() == 'A') ? 'B' : 'A';

        auto r_tampered = srv.route_http_request(make_req("GET", "/api/v1/auth/me", "", tampered));
        CHECK(r_tampered.status == 401);

        auto r_missing = srv.route_http_request(make_req("GET", "/api/v1/auth/me", "", ""));
        CHECK(r_missing.status == 401);
    });

    run_test("TC-AUTH-07", "Logout revokes token immediately; subsequent /auth/me returns 401", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto login = auth.login("AVES-VN-2027-0001", "202701");
        CHECK(login.http_status == 200);

        auto me_before = srv.route_http_request(make_req("GET", "/api/v1/auth/me", "", login.token));
        CHECK(me_before.status == 200);

        auto logout = srv.route_http_request(make_req("POST", "/api/v1/auth/logout", "", login.token));
        CHECK(logout.status == 200);

        auto me_after = srv.route_http_request(make_req("GET", "/api/v1/auth/me", "", login.token));
        CHECK(me_after.status == 401);
    });

    run_test("TC-AUTH-08", "Mobile WebSocket rejects missing/invalid token with close code 4401 & accepts valid token", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);
        CHECK(srv.start());

        // Missing token -> WS close code 4401
        auto ws_missing = ws_connect_and_read_first(srv.bound_port(), "/ws/mobile");
        CHECK(ws_missing.handshake_101);
        CHECK(ws_missing.opcode == 0x08U);
        CHECK(ws_missing.close_code == 4401U);

        // Invalid token -> WS close code 4401
        auto ws_invalid = ws_connect_and_read_first(srv.bound_port(), "/ws/mobile?token=fake.token");
        CHECK(ws_invalid.handshake_101);
        CHECK(ws_invalid.opcode == 0x08U);
        CHECK(ws_invalid.close_code == 4401U);

        // Valid token -> receives TelemetrySnapshot JSON text frame
        auto login = auth.login("AVES-VN-2027-0001", "202701");
        CHECK(login.http_status == 200);
        auto ws_ok = ws_connect_and_read_first(srv.bound_port(), "/ws/mobile?token=" + login.token);
        CHECK(ws_ok.handshake_101);
        CHECK(ws_ok.opcode == 0x01U);
        JsonValue snap;
        CHECK(JsonValue::parse(ws_ok.payload, snap));
        CHECK(snap.get("vehicle_id").as_string() == "AVES-VN-2027-0001");

        srv.stop();
    });

    // =========================================================================
    // Category 2: CAN Bus Protocol & Codec Integrity (TC-CAN-01..06)
    // =========================================================================

    run_test("TC-CAN-01", "Encode/Decode CAN 0x101 (speed, negative regen power, ride mode, throttle, motor temp)", []() {
        VcuMotorFrame in{};
        in.speed_kmh = 34.5;
        in.power_w = -720;
        in.ride_mode = RideMode::SPORT;
        in.throttle_pct = 68;
        in.motor_temp_c = 47.3;

        struct can_frame raw = encode_vcu_motor(in);
        CHECK(raw.can_id == CAN_ID_VCU_MOTOR);
        CHECK(raw.can_dlc == 8);

        DecodedCanFrame dec{};
        CHECK(decode_can_frame(raw, dec));
        CHECK(dec.type == CanFrameType::VCU_MOTOR);
        CHECK(std::fabs(dec.vcu_motor.speed_kmh - 34.5) < 0.05);
        CHECK(dec.vcu_motor.power_w == -720);
        CHECK(dec.vcu_motor.ride_mode == RideMode::SPORT);
        CHECK(dec.vcu_motor.throttle_pct == 68);
        CHECK(std::fabs(dec.vcu_motor.motor_temp_c - 47.3) < 0.05);
    });

    run_test("TC-CAN-02", "Encode/Decode CAN 0x102 (7 indicator bits, 32-bit ODO, 16-bit Trip, ambient lux)", []() {
        ControlsOdoFrame in{};
        in.left_turn = true;
        in.right_turn = false;
        in.high_beam = true;
        in.ready = true;
        in.kickstand_down = false;
        in.brake_active = true;
        in.charging = false;
        in.odometer_km = 12345.6;
        in.trip_km = 148.9;
        in.ambient_lux_pct = 24;

        struct can_frame raw = encode_controls_odo(in);
        CHECK(raw.can_id == CAN_ID_CONTROLS_ODO);
        DecodedCanFrame dec{};
        CHECK(decode_can_frame(raw, dec));
        CHECK(dec.type == CanFrameType::CONTROLS_ODO);
        CHECK(dec.controls_odo.left_turn == true);
        CHECK(dec.controls_odo.right_turn == false);
        CHECK(dec.controls_odo.high_beam == true);
        CHECK(dec.controls_odo.ready == true);
        CHECK(dec.controls_odo.kickstand_down == false);
        CHECK(dec.controls_odo.brake_active == true);
        CHECK(dec.controls_odo.charging == false);
        CHECK(std::fabs(dec.controls_odo.odometer_km - 12345.6) < 0.05);
        CHECK(std::fabs(dec.controls_odo.trip_km - 148.9) < 0.05);
        CHECK(dec.controls_odo.ambient_lux_pct == 24);
    });

    run_test("TC-CAN-03", "Encode/Decode CAN 0x201 (SOC, pack voltage, signed regen current, signed temp)", []() {
        BmsPackFrame in{};
        in.soc_pct = 78.4;
        in.pack_voltage_v = 61.8;
        in.pack_current_a = -15.6; // charging/regen negative current
        in.pack_temp_c = -4.5;     // cold negative temp preserved

        struct can_frame raw = encode_bms_pack(in);
        DecodedCanFrame dec{};
        CHECK(decode_can_frame(raw, dec));
        CHECK(dec.type == CanFrameType::BMS_PACK);
        CHECK(std::fabs(dec.bms_pack.soc_pct - 78.4) < 0.05);
        CHECK(std::fabs(dec.bms_pack.pack_voltage_v - 61.8) < 0.05);
        CHECK(std::fabs(dec.bms_pack.pack_current_a - (-15.6)) < 0.05);
        CHECK(std::fabs(dec.bms_pack.pack_temp_c - (-4.5)) < 0.05);
    });

    run_test("TC-CAN-04", "Encode/Decode CAN 0x202 (SOH, cell delta mV, cycles, hw fault mask, load kg)", []() {
        BmsHealthFrame in{};
        in.soh_pct = 96.5;
        in.cell_delta_mv = 320;
        in.cycle_count = 412;
        in.hw_fault_mask = BMS_FAULT_OVERHEAT | BMS_FAULT_CELL_IMBALANCE;
        in.load_kg = 85;

        struct can_frame raw = encode_bms_health(in);
        DecodedCanFrame dec{};
        CHECK(decode_can_frame(raw, dec));
        CHECK(dec.type == CanFrameType::BMS_HEALTH);
        CHECK(std::fabs(dec.bms_health.soh_pct - 96.5) < 0.05);
        CHECK(dec.bms_health.cell_delta_mv == 320);
        CHECK(dec.bms_health.cycle_count == 412);
        CHECK(dec.bms_health.hw_fault_mask == (BMS_FAULT_OVERHEAT | BMS_FAULT_CELL_IMBALANCE));
        CHECK(dec.bms_health.load_kg == 85);
    });

    run_test("TC-CAN-05", "CAN 0x301 vibration >= 70 while locked raises THEFT_ALARM (+ SoftCAN UDP roundtrip)", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);

        // Lock vehicle at speed 0
        auto lock_res = st.execute_command("AVES-VN-2027-0001", "LOCK", JsonValue());
        CHECK(lock_res.http_status == 200);
        CHECK(st.operational_state() == "LOCKED");

        // Send CAN 0x301 over real SoftCAN UDP socket
        CanTransport transport("none", 0);
        CHECK(transport.start([&st](const struct can_frame& f) { st.apply_can_frame(f); }));
        CHECK(transport.is_softcan_active());

        SecurityImuFrame imu{82, 18};
        CHECK(CanTransport::send_softcan_frame("127.0.0.1", transport.bound_softcan_port(), encode_security_imu(imu)));

        for (int i = 0; i < 40 && st.operational_state() != "THEFT_ALARM"; ++i) {
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
        }
        transport.stop();

        auto snap = st.to_telemetry_json();
        CHECK(snap.get("state").as_string() == "THEFT_ALARM");
        CHECK(snap.get("safety").get("theft_alarm").as_bool() == true);
    });

    run_test("TC-CAN-06", "Malformed / unknown CAN ID or invalid DLC (dlc != 8) safely ignored", []() {
        DecodedCanFrame dec{};
        struct can_frame bad_dlc{};
        bad_dlc.can_id = CAN_ID_VCU_MOTOR;
        bad_dlc.can_dlc = 5;
        CHECK(!decode_can_frame(bad_dlc, dec));

        struct can_frame unknown_id{};
        unknown_id.can_id = 0x7FF;
        unknown_id.can_dlc = 8;
        CHECK(!decode_can_frame(unknown_id, dec));

        struct can_frame ext_frame{};
        ext_frame.can_id = CAN_ID_VCU_MOTOR | CAN_EFF_FLAG;
        ext_frame.can_dlc = 8;
        CHECK(!decode_can_frame(ext_frame, dec));
    });

    // =========================================================================
    // Category 3: Vietnam Legal & QCVN Compliance Guards (TC-QCVN-01..06)
    // =========================================================================

    run_test("TC-QCVN-01", "Signed vehicle_profile.json SHA-256 verification (valid vs tampered)", []() {
        ComplianceGuard valid_guard;
        CHECK(valid_guard.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        CHECK(valid_guard.is_profile_sha256_valid() == true);

        // Create a tampered copy in /tmp
        const std::string tampered_path = "/tmp/voltos_test_tampered_profile.json";
        {
            std::ifstream src(config_path("vehicle_profile.json"), std::ios::binary);
            std::ofstream dst(tampered_path, std::ios::binary);
            dst << src.rdbuf() << "\n ";
        }
        ComplianceGuard tampered_guard;
        CHECK(tampered_guard.load_and_verify(tampered_path, config_path("vehicle_profile.sha256")));
        CHECK(tampered_guard.is_profile_sha256_valid() == false);
        CHECK(tampered_guard.tamper_event_count() >= 1);
        std::remove(tampered_path.c_str());
    });

    run_test("TC-QCVN-02", "Speedometer positive bias (QCVN 14:2024) across 0, 10, 34, 50 km/h", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));

        CHECK(comp.compute_display_speed_qcvn14(0.0) == 0);
        const double speeds[] = {10.0, 34.0, 50.0};
        for (double v_act : speeds) {
            int v_disp = comp.compute_display_speed_qcvn14(v_act);
            CHECK(static_cast<double>(v_disp) >= v_act);
            CHECK(static_cast<double>(v_disp) <= 1.1 * v_act + 4.0);
        }
        CHECK(comp.compute_display_speed_qcvn14(34.0) == 36);
    });

    run_test("TC-QCVN-03", "Electric Moped class ceiling (<=4000W, <=50 km/h) & OVERRIDE_SPEED_LIMIT 403", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        // Inject CAN frame exceeding moped legal limits (72 km/h, 5500W)
        VcuMotorFrame overspeed{};
        overspeed.speed_kmh = 72.0;
        overspeed.power_w = 5500;
        st.apply_can_frame(encode_vcu_motor(overspeed));

        auto snap = st.to_telemetry_json();
        CHECK(snap.get("vcu").get("actual_speed_kmh").as_double() <= 50.0);
        CHECK(snap.get("vcu").get("power_w").as_int() <= 4000);

        // Authenticated OVERRIDE_SPEED_LIMIT > 50 km/h -> 403 LEGAL_LIMIT_VIOLATION
        auto login = auth.login("AVES-VN-2027-0001", "202701");
        auto resp = srv.route_http_request(make_req(
            "POST", "/api/v1/vehicle/command",
            R"({"vehicle_id":"AVES-VN-2027-0001","command":"OVERRIDE_SPEED_LIMIT","value":65})",
            login.token));
        CHECK(resp.status == 403);
        JsonValue j;
        CHECK(JsonValue::parse(resp.body, j));
        CHECK(j.get("error").as_string() == "LEGAL_LIMIT_VIOLATION");
    });

    run_test("TC-QCVN-04", "BMS Overheat (>=55.0 degC) triggers BMS_OVERHEAT & CRITICAL_FAULT", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);

        BmsPackFrame hot{};
        hot.soc_pct = 75.0;
        hot.pack_voltage_v = 60.0;
        hot.pack_current_a = 25.0;
        hot.pack_temp_c = 58.5;
        auto alerts = st.apply_can_frame(encode_bms_pack(hot));
        CHECK(!alerts.empty());
        CHECK(alerts[0].code == "BMS_OVERHEAT");

        auto snap = st.to_telemetry_json();
        CHECK(snap.get("state").as_string() == "CRITICAL_FAULT");
        const auto& faults = snap.get("safety").get("critical_faults").as_array();
        bool found_overheat = false;
        for (const auto& f : faults) {
            if (f.as_string() == "BMS_OVERHEAT") found_overheat = true;
        }
        CHECK(found_overheat);
    });

    run_test("TC-QCVN-05", "BMS Cell Imbalance, Overcurrent, Undervoltage, Overvoltage deterministic faults", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));

        auto has_fault = [](const SafetyEvaluation& ev, const std::string& code) {
            for (const auto& f : ev.critical_faults) {
                if (f == code) return true;
            }
            return false;
        };

        BmsSafetyInput in_cell{};
        in_cell.cell_delta_mv = 300;
        CHECK(has_fault(comp.evaluate_bms_safety(in_cell, false), "BMS_CELL_IMBALANCE"));

        BmsSafetyInput in_oc{};
        in_oc.pack_current_a = 125.0;
        CHECK(has_fault(comp.evaluate_bms_safety(in_oc, false), "BMS_OVERCURRENT"));

        BmsSafetyInput in_uv{};
        in_uv.pack_voltage_v = 41.5;
        CHECK(has_fault(comp.evaluate_bms_safety(in_uv, false), "BMS_UNDERVOLTAGE"));

        BmsSafetyInput in_ov{};
        in_ov.pack_voltage_v = 67.5;
        CHECK(has_fault(comp.evaluate_bms_safety(in_ov, false), "BMS_OVERVOLTAGE"));
    });

    run_test("TC-QCVN-06", "Motion Lock (>5.0 km/h) & remote LOCK rejected with 409 while moving", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        // Stopped / slow <= 5.0 km/h -> motion_locked == false
        VcuMotorFrame slow{};
        slow.speed_kmh = 5.0;
        st.apply_can_frame(encode_vcu_motor(slow));
        CHECK(st.to_telemetry_json().get("compliance").get("motion_locked").as_bool() == false);

        // Moving > 5.0 km/h -> motion_locked == true
        VcuMotorFrame fast{};
        fast.speed_kmh = 25.0;
        st.apply_can_frame(encode_vcu_motor(fast));
        CHECK(st.to_telemetry_json().get("compliance").get("motion_locked").as_bool() == true);

        // Remote LOCK rejected with 409 while moving
        auto login = auth.login("AVES-VN-2027-0001", "202701");
        auto lock_resp = srv.route_http_request(make_req(
            "POST", "/api/v1/vehicle/command",
            R"({"vehicle_id":"AVES-VN-2027-0001","command":"LOCK"})",
            login.token));
        CHECK(lock_resp.status == 409);
    });

    // =========================================================================
    // Category 4: Watchdog & Fail-Safe Recovery (TC-WD-01..03)
    // =========================================================================

    run_test("TC-WD-01", "Active AI heartbeats within <3000ms -> ai.status == LIVE", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);

        AiUpdate upd{};
        upd.dynamic_range_km = 68.5;
        upd.linear_range_km = 78.4;
        upd.wh_per_km = 28.4;
        upd.anomaly_score = 0.04;
        upd.bms_ai_status = "NORMAL";
        upd.inference_latency_ms = 1.8;

        const int64_t t0 = 100000;
        st.apply_ai_update(upd, t0);

        auto snap = st.to_telemetry_json(t0 + 1500);
        CHECK(snap.get("ai").get("status").as_string() == "LIVE");
        CHECK(snap.get("ai").get("fallback_active").as_bool() == false);
        CHECK(std::fabs(snap.get("ai").get("dynamic_range_km").as_double() - 68.5) < 0.05);
    });

    run_test("TC-WD-02", "AI heartbeat timeout >3000ms -> DEGRADED + linear range fallback; speed/BMS unaffected", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);

        VcuMotorFrame vcu{};
        vcu.speed_kmh = 34.0;
        vcu.ride_mode = RideMode::NORMAL;
        st.apply_can_frame(encode_vcu_motor(vcu));

        BmsPackFrame bms{};
        bms.soc_pct = 80.0;
        bms.pack_voltage_v = 61.5;
        bms.pack_temp_c = 35.0;
        st.apply_can_frame(encode_bms_pack(bms));

        AiUpdate upd{};
        upd.dynamic_range_km = 66.0;
        const int64_t t0 = 200000;
        st.apply_ai_update(upd, t0);

        // 3500 ms later -> DEGRADED
        auto snap = st.to_telemetry_json(t0 + 3500);
        CHECK(snap.get("ai").get("status").as_string() == "DEGRADED");
        CHECK(snap.get("ai").get("fallback_active").as_bool() == true);
        // Linear fallback for 80% SOC, 100 km nominal, NORMAL (1.0) = 80.0 km
        CHECK(std::fabs(snap.get("ai").get("dynamic_range_km").as_double() - 80.0) < 0.05);
        // Speedometer & BMS unaffected
        CHECK(snap.get("vcu").get("display_speed_kmh").as_int() == 36);
        CHECK(std::fabs(snap.get("bms").get("soc_pct").as_double() - 80.0) < 0.05);
    });

    run_test("TC-WD-03", "AI heartbeat resumes -> Watchdog automatically restores LIVE", []() {
        Watchdog wd(3000);
        wd.record_heartbeat(10000);
        CHECK(wd.evaluate(11000).ai_status == "LIVE");
        CHECK(wd.evaluate(13500).ai_status == "DEGRADED");
        CHECK(wd.evaluate(13500).fallback_active == true);

        wd.record_heartbeat(14000);
        auto recovered = wd.evaluate(14200);
        CHECK(recovered.ai_status == "LIVE");
        CHECK(recovered.fallback_active == false);
    });

    // =========================================================================
    // Additional REST Contract Verification (e-Warranty, PDPL Privacy, TBT, Sim)
    // =========================================================================

    run_test("TC-API-EXTRA", "e-Warranty claim (201), PDPL privacy (200), TBT nav & /sim/control", []() {
        ComplianceGuard comp;
        CHECK(comp.load_and_verify(config_path("vehicle_profile.json"), config_path("vehicle_profile.sha256")));
        AuthManager auth;
        CHECK(auth.load_registry(config_path("vehicle_registry.json")));
        Watchdog wd(3000);
        VehicleState st(comp, auth, wd);
        HttpWsServer srv(0, comp, auth, st);

        auto login = auth.login("AVES-VN-2027-0001", "202701");
        CHECK(login.http_status == 200);

        // e-Warranty GET & Claim POST
        auto w_get = srv.route_http_request(make_req("GET", "/api/v1/warranty", "", login.token));
        CHECK(w_get.status == 200);
        JsonValue wj;
        CHECK(JsonValue::parse(w_get.body, wj));
        CHECK(wj.get("vin").as_string() == "RLVAV2027HN000001");
        CHECK(wj.get("maintenance_milestones").as_array().size() == 3);

        auto c_post = srv.route_http_request(make_req(
            "POST", "/api/v1/warranty/claim",
            R"({"vehicle_id":"AVES-VN-2027-0001","category":"BATTERY","description":"Cell balance check requested"})",
            login.token));
        CHECK(c_post.status == 201);
        JsonValue cj;
        CHECK(JsonValue::parse(c_post.body, cj));
        CHECK(cj.get("status").as_string() == "SUBMITTED");

        // PDPL Privacy GET & PUT
        auto p_put = srv.route_http_request(make_req(
            "PUT", "/api/v1/privacy",
            R"({"vehicle_id":"AVES-VN-2027-0001","gps_history_enabled":true,"offline_ai_only":false})",
            login.token));
        CHECK(p_put.status == 200);
        JsonValue pj;
        CHECK(JsonValue::parse(p_put.body, pj));
        CHECK(pj.get("gps_history_enabled").as_bool() == true);
        CHECK(pj.get("offline_ai_only").as_bool() == true); // Enforced PDPL invariant

        // TBT Navigation POST reflected in telemetry
        auto nav_post = srv.route_http_request(make_req(
            "POST", "/api/v1/navigation/tbt",
            R"({"vehicle_id":"AVES-VN-2027-0001","active":true,"provider":"GOOGLE_MAPS","destination":"Hồ Hoàn Kiếm","maneuver":"TURN_RIGHT","distance_m":180,"street_name":"Phố Huế","eta_min":12,"remaining_km":4.2,"in_lez_zone":true})",
            login.token));
        CHECK(nav_post.status == 200);
        auto snap = st.to_telemetry_json();
        CHECK(snap.get("navigation").get("active").as_bool() == true);
        CHECK(snap.get("navigation").get("in_lez_zone").as_bool() == true);

        // /api/v1/sim/control demo override
        auto sim_resp = srv.route_http_request(make_req(
            "POST", "/api/v1/sim/control",
            R"({"throttle_pct":60,"ride_mode":"NORMAL","ambient_lux_pct":20,"fault":"OVERHEAT"})"));
        CHECK(sim_resp.status == 200);
        JsonValue sj;
        CHECK(JsonValue::parse(sim_resp.body, sj));
        CHECK(sj.get("telemetry").get("state").as_string() == "CRITICAL_FAULT");
        CHECK(sj.get("telemetry").get("vcu").get("auto_night_mode").as_bool() == true);
    });

    std::cout << "\nSummary: " << g_passed << " passed, " << g_failed << " failed.\n";
    return (g_failed == 0) ? 0 : 1;
}
