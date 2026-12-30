#include "auth_manager.hpp"
#include "can_transport.hpp"
#include "compliance_guard.hpp"
#include "http_ws_server.hpp"
#include "vehicle_state.hpp"
#include "watchdog.hpp"

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <string>
#include <thread>

namespace {

std::atomic<bool> g_shutdown_requested{false};

void signal_handler(int /*signum*/) {
    g_shutdown_requested.store(true);
}

std::string resolve_default_config_dir() {
    namespace fs = std::filesystem;
    if (fs::exists("./config/vehicle_profile.json")) return "./config";
    if (fs::exists("../config/vehicle_profile.json")) return "../config";
    if (fs::exists("../../config/vehicle_profile.json")) return "../../config";
    if (fs::exists("/etc/voltos/vehicle_profile.json")) return "/etc/voltos";
    return "./config";
}

void print_usage(const char* prog) {
    std::cout << "Usage: " << prog << " [options]\n"
              << "  --port <port>           HTTP/WebSocket port (default: 8080)\n"
              << "  --can-iface <iface>     Linux SocketCAN interface (default: vcan0)\n"
              << "  --softcan-port <port>   SoftCAN UDP port (default: 9555)\n"
              << "  --config-dir <dir>      Path to config/ directory\n"
              << "  --help                  Show this help message\n";
}

} // namespace

int main(int argc, char* argv[]) {
    uint16_t http_port = 8080;
    std::string can_iface = "vcan0";
    uint16_t softcan_port = 9555;
    std::string config_dir = resolve_default_config_dir();

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--port" && i + 1 < argc) {
            http_port = static_cast<uint16_t>(std::atoi(argv[++i]));
        } else if (arg == "--can-iface" && i + 1 < argc) {
            can_iface = argv[++i];
        } else if (arg == "--softcan-port" && i + 1 < argc) {
            softcan_port = static_cast<uint16_t>(std::atoi(argv[++i]));
        } else if (arg == "--config-dir" && i + 1 < argc) {
            config_dir = argv[++i];
        } else if (arg == "--help" || arg == "-h") {
            print_usage(argv[0]);
            return 0;
        }
    }

    std::signal(SIGINT, signal_handler);
    std::signal(SIGTERM, signal_handler);
    std::signal(SIGPIPE, SIG_IGN);

    voltos::ComplianceGuard compliance;
    const std::string profile_path = config_dir + "/vehicle_profile.json";
    const std::string sha256_path  = config_dir + "/vehicle_profile.sha256";
    if (!compliance.load_and_verify(profile_path, sha256_path)) {
        std::cerr << "[VOLTOS] ERROR: Failed to load " << profile_path << "\n";
        return 1;
    }

    voltos::AuthManager auth(5, 30, 86400);
    const std::string registry_path = config_dir + "/vehicle_registry.json";
    if (!auth.load_registry(registry_path)) {
        std::cerr << "[VOLTOS] ERROR: Failed to load " << registry_path << "\n";
        return 1;
    }

    voltos::Watchdog watchdog(3000);
    voltos::VehicleState state(compliance, auth, watchdog);
    voltos::HttpWsServer server(http_port, compliance, auth, state);

    if (!server.start()) {
        std::cerr << "[VOLTOS] ERROR: Failed to start HTTP/WS server on port " << http_port << "\n";
        return 1;
    }

    voltos::CanTransport can_transport(can_iface, softcan_port);
    if (!can_transport.start([&state, &server](const struct can_frame& frame) {
            auto alerts = state.apply_can_frame(frame);
            if (!alerts.empty()) {
                server.push_alerts(alerts);
            }
        })) {
        std::cerr << "[VOLTOS] WARNING: CAN transport could not start; continuing in HTTP/Demo mode\n";
    }

    std::cout << "============================================================\n"
              << "  VoltOS Core C++17 Daemon (AVES Smart EV Cockpit)\n"
              << "============================================================\n"
              << "  Vehicle ID       : " << compliance.profile().vehicle_id << " (" << compliance.profile().model_name << ")\n"
              << "  Legal Class      : " << compliance.profile().vehicle_class
              << " (<= " << compliance.profile().legal_max_speed_kmh << " km/h, <= "
              << compliance.profile().legal_max_power_w << " W)\n"
              << "  Profile SHA-256  : " << (compliance.is_profile_sha256_valid() ? "VERIFIED" : "INVALID!") << "\n"
              << "  HTTP / WebSocket : http://0.0.0.0:" << server.bound_port() << "\n"
              << "  SocketCAN        : " << (can_transport.is_socketcan_active() ? can_iface + " (ACTIVE)" : can_iface + " (unavailable, using SoftCAN)") << "\n"
              << "  SoftCAN UDP      : " << (can_transport.is_softcan_active() ? "0.0.0.0:" + std::to_string(can_transport.bound_softcan_port()) : "inactive") << "\n"
              << "============================================================\n"
              << std::flush;

    while (!g_shutdown_requested.load()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }

    std::cout << "\n[VOLTOS] Shutdown signal received; stopping services cleanly...\n";
    can_transport.stop();
    server.stop();
    std::cout << "[VOLTOS] Shutdown complete.\n";
    return 0;
}
