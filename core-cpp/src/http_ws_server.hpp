#pragma once

#include "auth_manager.hpp"
#include "compliance_guard.hpp"
#include "json_util.hpp"
#include "vehicle_state.hpp"

#include <atomic>
#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace voltos {

struct HttpRequest {
    std::string method;
    std::string path;
    std::map<std::string, std::string> query_params;
    std::map<std::string, std::string> headers; // lower-cased keys
    std::string body;
};

struct HttpResponse {
    int status = 200;
    std::string content_type = "application/json";
    std::string body;
    std::map<std::string, std::string> extra_headers;
};

/**
 * Multi-threaded POSIX HTTP/1.1 + RFC 6455 WebSocket server for VoltOS Core.
 * - Serves all REST endpoints in 04_FLOWS_AND_PROTOCOLS.md with CORS
 * - Streams TelemetrySnapshot at 20 Hz on /ws/cockpit
 * - Streams authenticated telemetry + CRITICAL alerts on /ws/mobile?token=<bearer>
 * - Rejects unauthorized /ws/mobile connections with HTTP 401 or WS close code 4401
 */
class HttpWsServer {
public:
    HttpWsServer(uint16_t port,
                 ComplianceGuard& compliance,
                 AuthManager& auth,
                 VehicleState& state);
    ~HttpWsServer();

    HttpWsServer(const HttpWsServer&) = delete;
    HttpWsServer& operator=(const HttpWsServer&) = delete;

    /** Binds listening socket and starts accept + WebSocket broadcast threads. */
    bool start();

    /** Stops all threads and closes all sockets cleanly. */
    void stop();

    uint16_t bound_port() const { return bound_port_; }

    /** Queues critical safety / theft alerts for immediate push to /ws/mobile clients. */
    void push_alerts(const std::vector<AlertEvent>& alerts);

    /** Pure REST router exposed publicly for deterministic unit testing and HTTP handling. */
    HttpResponse route_http_request(const HttpRequest& req);

    /** Computes RFC 6455 Sec-WebSocket-Accept header value from Sec-WebSocket-Key. */
    static std::string compute_ws_accept_key(const std::string& client_key);

    /** Encodes a server-to-client RFC 6455 frame (unmasked). */
    static std::string build_ws_frame(uint8_t opcode, const std::string& payload);

    /** Encodes a server-to-client RFC 6455 Close frame with 16-bit big-endian status code. */
    static std::string build_ws_close_frame(uint16_t code, const std::string& reason);

private:
    struct WsClient {
        int fd = -1;
        bool is_mobile = false;
        std::string vehicle_id;
    };

    void accept_loop();
    void handle_client_socket(int client_fd);
    void ws_loop();
    void remove_ws_client_locked(size_t index);

    static bool read_http_request(int fd, HttpRequest& out);
    static bool send_all(int fd, const void* data, size_t len);
    static std::string format_http_response(const HttpResponse& resp);
    static std::string extract_bearer_token(const HttpRequest& req);
    static std::string status_reason(int status);
    static std::string url_decode(const std::string& s);
    static void parse_query_string(const std::string& qs, std::map<std::string, std::string>& out);

    uint16_t port_;
    uint16_t bound_port_ = 0;
    int listen_fd_ = -1;

    ComplianceGuard& compliance_;
    AuthManager& auth_;
    VehicleState& state_;

    std::atomic<bool> running_{false};
    std::thread accept_thread_;
    std::thread ws_thread_;

    std::mutex ws_mutex_;
    std::vector<WsClient> ws_clients_;
    std::vector<AlertEvent> pending_alerts_;
};

} // namespace voltos
