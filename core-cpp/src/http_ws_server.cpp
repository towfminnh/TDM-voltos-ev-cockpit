#include "http_ws_server.hpp"
#include "watchdog.hpp"

#include <algorithm>
#include <arpa/inet.h>
#include <cctype>
#include <cerrno>
#include <cstring>
#include <iostream>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <openssl/evp.h>
#include <poll.h>
#include <sstream>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

namespace voltos {

namespace {

constexpr const char* kWsMagicGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

std::string to_lower_ascii(std::string s) {
    for (char& c : s) {
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return s;
}

std::string trim_ascii(const std::string& s) {
    size_t start = 0;
    while (start < s.size() && (s[start] == ' ' || s[start] == '\t' || s[start] == '\r' || s[start] == '\n')) {
        ++start;
    }
    size_t end = s.size();
    while (end > start && (s[end - 1] == ' ' || s[end - 1] == '\t' || s[end - 1] == '\r' || s[end - 1] == '\n')) {
        --end;
    }
    return s.substr(start, end - start);
}

HttpResponse json_response(int status, const JsonValue& body) {
    HttpResponse resp{};
    resp.status = status;
    resp.content_type = "application/json; charset=utf-8";
    resp.body = body.dump();
    return resp;
}

HttpResponse error_response(int status, const std::string& error_code) {
    JsonValue obj = JsonValue::make_object();
    obj["error"] = error_code;
    return json_response(status, obj);
}

} // namespace

HttpWsServer::HttpWsServer(uint16_t port,
                           ComplianceGuard& compliance,
                           AuthManager& auth,
                           VehicleState& state)
    : port_(port), compliance_(compliance), auth_(auth), state_(state) {}

HttpWsServer::~HttpWsServer() {
    stop();
}

std::string HttpWsServer::compute_ws_accept_key(const std::string& client_key) {
    const std::string combined = trim_ascii(client_key) + kWsMagicGuid;
    unsigned char sha1_digest[EVP_MAX_MD_SIZE];
    unsigned int sha1_len = 0;
    if (EVP_Digest(combined.data(), combined.size(), sha1_digest, &sha1_len, EVP_sha1(), nullptr) != 1) {
        return {};
    }
    unsigned char b64[64];
    int b64_len = EVP_EncodeBlock(b64, sha1_digest, static_cast<int>(sha1_len));
    if (b64_len <= 0) {
        return {};
    }
    return std::string(reinterpret_cast<const char*>(b64), static_cast<size_t>(b64_len));
}

std::string HttpWsServer::build_ws_frame(uint8_t opcode, const std::string& payload) {
    std::string frame;
    const size_t len = payload.size();
    frame.reserve(len + 10);
    frame.push_back(static_cast<char>(0x80U | (opcode & 0x0FU))); // FIN=1

    if (len < 126U) {
        frame.push_back(static_cast<char>(len));
    } else if (len <= 65535U) {
        frame.push_back(static_cast<char>(126U));
        frame.push_back(static_cast<char>((len >> 8U) & 0xFFU));
        frame.push_back(static_cast<char>(len & 0xFFU));
    } else {
        frame.push_back(static_cast<char>(127U));
        uint64_t len64 = static_cast<uint64_t>(len);
        for (int shift = 56; shift >= 0; shift -= 8) {
            frame.push_back(static_cast<char>((len64 >> static_cast<unsigned int>(shift)) & 0xFFU));
        }
    }
    frame.append(payload);
    return frame;
}

std::string HttpWsServer::build_ws_close_frame(uint16_t code, const std::string& reason) {
    std::string payload;
    payload.reserve(2 + reason.size());
    payload.push_back(static_cast<char>((code >> 8U) & 0xFFU));
    payload.push_back(static_cast<char>(code & 0xFFU));
    payload.append(reason);
    return build_ws_frame(0x08U, payload);
}

bool HttpWsServer::start() {
    if (running_.load()) {
        return true;
    }

    listen_fd_ = ::socket(AF_INET, SOCK_STREAM, 0);
    if (listen_fd_ < 0) {
        std::cerr << "[HTTP] Failed to create listen socket\n";
        return false;
    }

    int reuse = 1;
    ::setsockopt(listen_fd_, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));

    struct sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons(port_);

    if (::bind(listen_fd_, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) < 0) {
        std::cerr << "[HTTP] Failed to bind port " << port_ << ": " << std::strerror(errno) << "\n";
        ::close(listen_fd_);
        listen_fd_ = -1;
        return false;
    }

    struct sockaddr_in bound{};
    socklen_t blen = sizeof(bound);
    if (::getsockname(listen_fd_, reinterpret_cast<struct sockaddr*>(&bound), &blen) == 0) {
        bound_port_ = ntohs(bound.sin_port);
    } else {
        bound_port_ = port_;
    }

    if (::listen(listen_fd_, 64) < 0) {
        std::cerr << "[HTTP] Failed to listen on port " << bound_port_ << "\n";
        ::close(listen_fd_);
        listen_fd_ = -1;
        return false;
    }

    running_.store(true);
    accept_thread_ = std::thread(&HttpWsServer::accept_loop, this);
    ws_thread_ = std::thread(&HttpWsServer::ws_loop, this);
    return true;
}

void HttpWsServer::stop() {
    running_.store(false);

    if (listen_fd_ >= 0) {
        ::shutdown(listen_fd_, SHUT_RDWR);
        ::close(listen_fd_);
        listen_fd_ = -1;
    }

    if (accept_thread_.joinable()) {
        accept_thread_.join();
    }
    if (ws_thread_.joinable()) {
        ws_thread_.join();
    }

    std::lock_guard<std::mutex> lock(ws_mutex_);
    for (const auto& c : ws_clients_) {
        if (c.is_mobile) {
            state_.set_mobile_ws_connected(c.vehicle_id, false);
        }
        ::close(c.fd);
    }
    ws_clients_.clear();
}

void HttpWsServer::push_alerts(const std::vector<AlertEvent>& alerts) {
    if (alerts.empty()) return;
    std::lock_guard<std::mutex> lock(ws_mutex_);
    for (const auto& a : alerts) {
        pending_alerts_.push_back(a);
    }
}

void HttpWsServer::accept_loop() {
    while (running_.load()) {
        struct pollfd pfd{};
        pfd.fd = listen_fd_;
        pfd.events = POLLIN;
        int ret = ::poll(&pfd, 1, 100);
        if (ret <= 0) {
            continue;
        }
        if ((pfd.revents & POLLIN) == 0) {
            continue;
        }

        struct sockaddr_in client_addr{};
        socklen_t addr_len = sizeof(client_addr);
        int client_fd = ::accept(listen_fd_, reinterpret_cast<struct sockaddr*>(&client_addr), &addr_len);
        if (client_fd < 0) {
            continue;
        }

        int nodelay = 1;
        ::setsockopt(client_fd, IPPROTO_TCP, TCP_NODELAY, &nodelay, sizeof(nodelay));

        struct timeval tv{};
        tv.tv_sec = 2;
        tv.tv_usec = 0;
        ::setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
        ::setsockopt(client_fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

        handle_client_socket(client_fd);
    }
}

void HttpWsServer::handle_client_socket(int client_fd) {
    HttpRequest req{};
    if (!read_http_request(client_fd, req)) {
        ::close(client_fd);
        return;
    }

    auto upg_it = req.headers.find("upgrade");
    const bool is_ws_upgrade = (upg_it != req.headers.end() &&
                                to_lower_ascii(upg_it->second).find("websocket") != std::string::npos);

    if (req.path == "/ws/cockpit" || req.path == "/ws/mobile") {
        auto key_it = req.headers.find("sec-websocket-key");
        if (!is_ws_upgrade || key_it == req.headers.end()) {
            HttpResponse resp = (req.path == "/ws/mobile")
                                    ? error_response(401, "UNAUTHORIZED")
                                    : error_response(400, "WEBSOCKET_UPGRADE_REQUIRED");
            std::string raw = format_http_response(resp);
            send_all(client_fd, raw.data(), raw.size());
            ::close(client_fd);
            return;
        }

        const std::string accept_key = compute_ws_accept_key(key_it->second);
        std::ostringstream hs;
        hs << "HTTP/1.1 101 Switching Protocols\r\n"
           << "Upgrade: websocket\r\n"
           << "Connection: Upgrade\r\n"
           << "Sec-WebSocket-Accept: " << accept_key << "\r\n\r\n";
        const std::string hs_str = hs.str();

        if (req.path == "/ws/mobile") {
            std::string token;
            auto qit = req.query_params.find("token");
            if (qit != req.query_params.end()) {
                token = qit->second;
            }
            if (token.empty()) {
                token = extract_bearer_token(req);
            }
            TokenClaims claims = auth_.verify_token(token);
            if (!claims.valid) {
                // Upgrade and immediately reject with RFC 6455 close code 4401 per 04_FLOWS_AND_PROTOCOLS.md
                send_all(client_fd, hs_str.data(), hs_str.size());
                std::string close_frame = build_ws_close_frame(4401U, "UNAUTHORIZED");
                send_all(client_fd, close_frame.data(), close_frame.size());
                ::shutdown(client_fd, SHUT_RDWR);
                ::close(client_fd);
                return;
            }

            if (!send_all(client_fd, hs_str.data(), hs_str.size())) {
                ::close(client_fd);
                return;
            }

            // Push initial telemetry snapshot if matching active vehicle
            if (claims.vehicle_id == compliance_.profile().vehicle_id) {
                std::string init_frame = build_ws_frame(0x01U, state_.to_telemetry_json().dump());
                send_all(client_fd, init_frame.data(), init_frame.size());
            }

            state_.set_mobile_ws_connected(claims.vehicle_id, true);
            std::lock_guard<std::mutex> lock(ws_mutex_);
            ws_clients_.push_back(WsClient{client_fd, true, claims.vehicle_id});
            return;
        }

        // /ws/cockpit
        if (!send_all(client_fd, hs_str.data(), hs_str.size())) {
            ::close(client_fd);
            return;
        }
        std::string init_frame = build_ws_frame(0x01U, state_.to_telemetry_json().dump());
        send_all(client_fd, init_frame.data(), init_frame.size());

        std::lock_guard<std::mutex> lock(ws_mutex_);
        ws_clients_.push_back(WsClient{client_fd, false, compliance_.profile().vehicle_id});
        return;
    }

    // Standard HTTP/1.1 REST request
    HttpResponse resp = route_http_request(req);
    std::string raw = format_http_response(resp);
    send_all(client_fd, raw.data(), raw.size());
    ::shutdown(client_fd, SHUT_WR);
    ::close(client_fd);
}

void HttpWsServer::remove_ws_client_locked(size_t index) {
    if (index >= ws_clients_.size()) return;
    WsClient c = ws_clients_[index];
    if (c.is_mobile) {
        state_.set_mobile_ws_connected(c.vehicle_id, false);
    }
    ::close(c.fd);
    ws_clients_.erase(ws_clients_.begin() + static_cast<std::ptrdiff_t>(index));
}

void HttpWsServer::ws_loop() {
    int64_t last_broadcast_ms = Watchdog::now_steady_ms();

    while (running_.load()) {
        std::vector<struct pollfd> pfds;
        {
            std::lock_guard<std::mutex> lock(ws_mutex_);
            pfds.reserve(ws_clients_.size());
            for (const auto& c : ws_clients_) {
                pfds.push_back(pollfd{c.fd, POLLIN, 0});
            }
        }

        if (!pfds.empty()) {
            int ret = ::poll(pfds.data(), static_cast<nfds_t>(pfds.size()), 25);
            if (ret > 0) {
                std::lock_guard<std::mutex> lock(ws_mutex_);
                for (size_t i = ws_clients_.size(); i > 0; --i) {
                    const size_t idx = i - 1;
                    if (idx >= pfds.size()) continue;
                    const short rev = pfds[idx].revents;
                    if ((rev & (POLLHUP | POLLERR | POLLNVAL)) != 0) {
                        remove_ws_client_locked(idx);
                        continue;
                    }
                    if ((rev & POLLIN) != 0) {
                        unsigned char buf[256];
                        ssize_t n = ::recv(ws_clients_[idx].fd, buf, sizeof(buf), MSG_DONTWAIT);
                        if (n <= 0) {
                            remove_ws_client_locked(idx);
                            continue;
                        }
                        uint8_t opcode = buf[0] & 0x0FU;
                        if (opcode == 0x08U) { // CLOSE
                            std::string close_resp = build_ws_close_frame(1000U, "BYE");
                            send_all(ws_clients_[idx].fd, close_resp.data(), close_resp.size());
                            remove_ws_client_locked(idx);
                        } else if (opcode == 0x09U) { // PING -> PONG
                            std::string pong = build_ws_frame(0x0AU, "");
                            send_all(ws_clients_[idx].fd, pong.data(), pong.size());
                        }
                    }
                }
            }
        } else {
            std::this_thread::sleep_for(std::chrono::milliseconds(25));
        }

        // Flush any immediate critical alerts to /ws/mobile clients
        std::vector<AlertEvent> alerts_to_send;
        {
            std::lock_guard<std::mutex> lock(ws_mutex_);
            alerts_to_send.swap(pending_alerts_);
        }
        if (!alerts_to_send.empty()) {
            std::lock_guard<std::mutex> lock(ws_mutex_);
            for (const auto& alert : alerts_to_send) {
                JsonValue msg = JsonValue::make_object();
                msg["type"]         = "ALERT";
                msg["severity"]     = alert.severity;
                msg["code"]         = alert.code;
                msg["vehicle_id"]   = alert.vehicle_id;
                msg["timestamp_ms"] = alert.timestamp_ms;
                std::string frame = build_ws_frame(0x01U, msg.dump());

                for (size_t i = ws_clients_.size(); i > 0; --i) {
                    const size_t idx = i - 1;
                    if (ws_clients_[idx].is_mobile && ws_clients_[idx].vehicle_id == alert.vehicle_id) {
                        if (!send_all(ws_clients_[idx].fd, frame.data(), frame.size())) {
                            remove_ws_client_locked(idx);
                        }
                    }
                }
            }
        }

        // Broadcast TelemetrySnapshot at 20 Hz (every 50 ms)
        const int64_t now_ms = Watchdog::now_steady_ms();
        if (now_ms - last_broadcast_ms >= 50) {
            last_broadcast_ms = now_ms;
            std::lock_guard<std::mutex> lock(ws_mutex_);
            if (!ws_clients_.empty()) {
                const std::string active_vid = compliance_.profile().vehicle_id;
                const std::string frame = build_ws_frame(0x01U, state_.to_telemetry_json(now_ms).dump());
                for (size_t i = ws_clients_.size(); i > 0; --i) {
                    const size_t idx = i - 1;
                    if (!ws_clients_[idx].is_mobile || ws_clients_[idx].vehicle_id == active_vid) {
                        if (!send_all(ws_clients_[idx].fd, frame.data(), frame.size())) {
                            remove_ws_client_locked(idx);
                        }
                    }
                }
            }
        }
    }
}

HttpResponse HttpWsServer::route_http_request(const HttpRequest& req) {
    // Handle CORS preflight
    if (req.method == "OPTIONS") {
        HttpResponse resp{};
        resp.status = 204;
        resp.content_type = "text/plain";
        resp.body = "";
        return resp;
    }

    // 1. GET /api/v1/health
    if (req.method == "GET" && req.path == "/api/v1/health") {
        return json_response(200, state_.to_health_json());
    }

    // 2. GET /api/v1/telemetry/raw
    if (req.method == "GET" && req.path == "/api/v1/telemetry/raw") {
        return json_response(200, state_.to_telemetry_json());
    }

    // 3. POST /api/v1/auth/login
    if (req.method == "POST" && req.path == "/api/v1/auth/login") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        const std::string vehicle_id = body.get("vehicle_id").as_string();
        const std::string pin = body.get("pin").as_string();
        if (vehicle_id.empty() || pin.empty()) {
            return error_response(400, "MISSING_CREDENTIALS");
        }

        LoginResult lr = auth_.login(vehicle_id, pin);
        JsonValue out = JsonValue::make_object();
        if (lr.http_status == 200) {
            out["token"]         = lr.token;
            out["vehicle_id"]    = lr.vehicle.vehicle_id;
            out["vin"]           = lr.vehicle.vin;
            out["model_name"]    = lr.vehicle.model_name;
            out["vehicle_class"] = lr.vehicle.vehicle_class;
            out["owner_name"]    = lr.vehicle.owner_name;
            out["expires_at"]    = lr.expires_at;
            return json_response(200, out);
        }
        out["error"] = lr.error;
        if (lr.http_status == 429) {
            out["retry_after_sec"] = lr.retry_after_sec;
            HttpResponse resp = json_response(429, out);
            resp.extra_headers["Retry-After"] = std::to_string(lr.retry_after_sec);
            return resp;
        }
        out["attempts_remaining"] = lr.attempts_remaining;
        return json_response(401, out);
    }

    // 4. POST /api/v1/auth/logout
    if (req.method == "POST" && req.path == "/api/v1/auth/logout") {
        const std::string token = extract_bearer_token(req);
        if (!auth_.revoke_token(token)) {
            return error_response(401, "UNAUTHORIZED");
        }
        JsonValue out = JsonValue::make_object();
        out["status"] = "LOGGED_OUT";
        return json_response(200, out);
    }

    // 5. GET /api/v1/auth/me
    if (req.method == "GET" && req.path == "/api/v1/auth/me") {
        const std::string token = extract_bearer_token(req);
        TokenClaims claims = auth_.verify_token(token);
        if (!claims.valid) {
            return error_response(401, "UNAUTHORIZED");
        }
        VehicleRecord rec{};
        if (!auth_.get_vehicle(claims.vehicle_id, rec)) {
            return error_response(404, "VEHICLE_NOT_FOUND");
        }
        JsonValue out = JsonValue::make_object();
        out["vehicle_id"]          = rec.vehicle_id;
        out["vin"]                 = rec.vin;
        out["model_name"]          = rec.model_name;
        out["vehicle_class"]       = rec.vehicle_class;
        out["owner_name"]          = rec.owner_name;
        out["legal_max_speed_kmh"] = rec.legal_max_speed_kmh;
        out["legal_max_power_w"]   = rec.legal_max_power_w;
        out["os_version"]          = compliance_.profile().os_version;
        out["firmware_version"]    = compliance_.profile().firmware_version;
        out["expires_at"]          = claims.expires_at;
        return json_response(200, out);
    }

    // 6. POST /api/v1/internal/ai-update
    if (req.method == "POST" && req.path == "/api/v1/internal/ai-update") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        AiUpdate upd{};
        upd.dynamic_range_km     = body.get("dynamic_range_km").as_double(0.0);
        upd.linear_range_km      = body.get("linear_range_km").as_double(0.0);
        upd.wh_per_km            = body.get("wh_per_km").as_double(28.0);
        upd.anomaly_score        = body.get("anomaly_score").as_double(0.0);
        upd.bms_ai_status        = body.get("bms_ai_status").as_string_or("NORMAL");
        upd.inference_latency_ms = body.has("inference_latency_ms")
                                       ? body.get("inference_latency_ms").as_double(0.0)
                                       : body.get("latency_ms").as_double(0.0);
        upd.model_version        = body.get("model_version").as_string_or("1.0.0");

        state_.apply_ai_update(upd);
        JsonValue out = JsonValue::make_object();
        out["status"] = "OK";
        out["ai_status"] = "LIVE";
        return json_response(200, out);
    }

    // 7. POST /api/v1/vehicle/command (Bearer, scoped)
    if (req.method == "POST" && req.path == "/api/v1/vehicle/command") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        const std::string token = extract_bearer_token(req);
        const std::string target_vid = body.get("vehicle_id").as_string();
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        const std::string cmd = body.get("command").as_string();
        CommandResult cr = state_.execute_command(effective_vid, cmd, body.get("value"));
        return json_response(cr.http_status, cr.body);
    }

    // 8. POST /api/v1/navigation/tbt (Bearer, scoped)
    if (req.method == "POST" && req.path == "/api/v1/navigation/tbt") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        const std::string token = extract_bearer_token(req);
        const std::string target_vid = body.get("vehicle_id").as_string();
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        return json_response(200, state_.update_navigation(effective_vid, body));
    }

    // 9. GET /api/v1/warranty (Bearer, scoped)
    if (req.method == "GET" && req.path == "/api/v1/warranty") {
        const std::string token = extract_bearer_token(req);
        std::string target_vid;
        auto qit = req.query_params.find("vehicle_id");
        if (qit != req.query_params.end()) {
            target_vid = qit->second;
        }
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        return json_response(200, state_.get_warranty_json(effective_vid));
    }

    // 10. POST /api/v1/warranty/claim (Bearer, scoped)
    if (req.method == "POST" && req.path == "/api/v1/warranty/claim") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        const std::string token = extract_bearer_token(req);
        const std::string target_vid = body.get("vehicle_id").as_string();
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        CommandResult cr = state_.submit_warranty_claim(
            effective_vid,
            body.get("category").as_string(),
            body.get("description").as_string());
        return json_response(cr.http_status, cr.body);
    }

    // 11. GET /api/v1/privacy (Bearer, scoped)
    if (req.method == "GET" && req.path == "/api/v1/privacy") {
        const std::string token = extract_bearer_token(req);
        std::string target_vid;
        auto qit = req.query_params.find("vehicle_id");
        if (qit != req.query_params.end()) {
            target_vid = qit->second;
        }
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        return json_response(200, state_.get_privacy_json(effective_vid));
    }

    // 12. PUT /api/v1/privacy (also accepts POST alias for mobile compatibility)
    if ((req.method == "PUT" || req.method == "POST") && req.path == "/api/v1/privacy") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        const std::string token = extract_bearer_token(req);
        const std::string target_vid = body.get("vehicle_id").as_string();
        AuthCheckResult check = auth_.authorize(token, target_vid);
        if (check.http_status != 200) {
            return error_response(check.http_status, check.error);
        }
        const std::string effective_vid = target_vid.empty() ? check.claims.vehicle_id : target_vid;
        return json_response(200, state_.update_privacy(effective_vid, body));
    }

    // 13. POST /api/v1/sim/control (Public demo override)
    if (req.method == "POST" && req.path == "/api/v1/sim/control") {
        JsonValue body;
        if (!JsonValue::parse(req.body, body) || !body.is_object()) {
            return error_response(400, "INVALID_JSON");
        }
        auto alerts = state_.apply_sim_control(body);
        push_alerts(alerts);
        JsonValue out = JsonValue::make_object();
        out["status"] = "APPLIED";
        out["telemetry"] = state_.to_telemetry_json();
        return json_response(200, out);
    }

    return error_response(404, "NOT_FOUND");
}

bool HttpWsServer::read_http_request(int fd, HttpRequest& out) {
    std::string raw;
    raw.reserve(4096);
    char buf[2048];
    size_t header_end = std::string::npos;

    while (header_end == std::string::npos && raw.size() < 65536U) {
        ssize_t n = ::recv(fd, buf, sizeof(buf), 0);
        if (n <= 0) {
            return false;
        }
        raw.append(buf, static_cast<size_t>(n));
        header_end = raw.find("\r\n\r\n");
    }
    if (header_end == std::string::npos) {
        return false;
    }

    const std::string header_block = raw.substr(0, header_end);
    std::istringstream iss(header_block);
    std::string request_line;
    if (!std::getline(iss, request_line)) {
        return false;
    }
    if (!request_line.empty() && request_line.back() == '\r') {
        request_line.pop_back();
    }

    std::istringstream rl(request_line);
    std::string target;
    std::string version;
    if (!(rl >> out.method >> target >> version)) {
        return false;
    }

    const size_t qpos = target.find('?');
    if (qpos != std::string::npos) {
        out.path = target.substr(0, qpos);
        parse_query_string(target.substr(qpos + 1), out.query_params);
    } else {
        out.path = target;
    }

    std::string line;
    while (std::getline(iss, line)) {
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }
        const size_t colon = line.find(':');
        if (colon == std::string::npos) continue;
        std::string key = to_lower_ascii(trim_ascii(line.substr(0, colon)));
        std::string val = trim_ascii(line.substr(colon + 1));
        out.headers[std::move(key)] = std::move(val);
    }

    size_t content_length = 0;
    auto cl_it = out.headers.find("content-length");
    if (cl_it != out.headers.end()) {
        try {
            long long cl = std::stoll(cl_it->second);
            if (cl > 0 && cl <= 1048576) {
                content_length = static_cast<size_t>(cl);
            }
        } catch (...) {
            return false;
        }
    }

    const size_t body_start = header_end + 4;
    if (raw.size() > body_start) {
        out.body = raw.substr(body_start);
    }
    while (out.body.size() < content_length) {
        ssize_t n = ::recv(fd, buf, sizeof(buf), 0);
        if (n <= 0) {
            break;
        }
        out.body.append(buf, static_cast<size_t>(n));
    }
    if (out.body.size() > content_length && content_length > 0) {
        out.body.resize(content_length);
    }
    return true;
}

bool HttpWsServer::send_all(int fd, const void* data, size_t len) {
    const char* ptr = static_cast<const char*>(data);
    size_t total = 0;
    while (total < len) {
        ssize_t n = ::send(fd, ptr + total, len - total, MSG_NOSIGNAL);
        if (n <= 0) {
            if (errno == EINTR) continue;
            return false;
        }
        total += static_cast<size_t>(n);
    }
    return true;
}

std::string HttpWsServer::format_http_response(const HttpResponse& resp) {
    std::ostringstream oss;
    oss << "HTTP/1.1 " << resp.status << " " << status_reason(resp.status) << "\r\n"
        << "Content-Type: " << resp.content_type << "\r\n"
        << "Content-Length: " << resp.body.size() << "\r\n"
        << "Access-Control-Allow-Origin: *\r\n"
        << "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n"
        << "Access-Control-Allow-Headers: Content-Type, Authorization\r\n"
        << "Connection: close\r\n";
    for (const auto& kv : resp.extra_headers) {
        oss << kv.first << ": " << kv.second << "\r\n";
    }
    oss << "\r\n" << resp.body;
    return oss.str();
}

std::string HttpWsServer::extract_bearer_token(const HttpRequest& req) {
    auto it = req.headers.find("authorization");
    if (it == req.headers.end()) {
        return {};
    }
    const std::string& val = it->second;
    const std::string prefix = "bearer ";
    if (val.size() > prefix.size() && to_lower_ascii(val.substr(0, prefix.size())) == prefix) {
        return trim_ascii(val.substr(prefix.size()));
    }
    return {};
}

std::string HttpWsServer::status_reason(int status) {
    switch (status) {
        case 200: return "OK";
        case 201: return "Created";
        case 204: return "No Content";
        case 400: return "Bad Request";
        case 401: return "Unauthorized";
        case 403: return "Forbidden";
        case 404: return "Not Found";
        case 409: return "Conflict";
        case 429: return "Too Many Requests";
        case 500: return "Internal Server Error";
        default:  return "OK";
    }
}

std::string HttpWsServer::url_decode(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '%' && i + 2 < s.size()) {
            char hex[3] = {s[i + 1], s[i + 2], '\0'};
            char* endp = nullptr;
            long val = std::strtol(hex, &endp, 16);
            if (endp == hex + 2) {
                out.push_back(static_cast<char>(val));
                i += 2;
                continue;
            }
        } else if (s[i] == '+') {
            out.push_back(' ');
            continue;
        }
        out.push_back(s[i]);
    }
    return out;
}

void HttpWsServer::parse_query_string(const std::string& qs, std::map<std::string, std::string>& out) {
    size_t pos = 0;
    while (pos < qs.size()) {
        size_t amp = qs.find('&', pos);
        if (amp == std::string::npos) amp = qs.size();
        std::string pair = qs.substr(pos, amp - pos);
        size_t eq = pair.find('=');
        if (eq != std::string::npos) {
            std::string k = url_decode(pair.substr(0, eq));
            std::string v = url_decode(pair.substr(eq + 1));
            out[std::move(k)] = std::move(v);
        } else if (!pair.empty()) {
            out[url_decode(pair)] = "";
        }
        pos = amp + 1;
    }
}

} // namespace voltos
