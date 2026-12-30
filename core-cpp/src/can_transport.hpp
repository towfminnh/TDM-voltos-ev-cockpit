#pragma once

#include <atomic>
#include <cstdint>
#include <functional>
#include <linux/can.h>
#include <string>
#include <thread>

namespace voltos {

/**
 * Dual-mode CAN Bus Receiver supporting:
 *   1. Linux SocketCAN (AF_CAN on vcan0 / can0)
 *   2. SoftCAN UDP socket (default port 9555) receiving 16-byte struct can_frame packets.
 * Both transports may run concurrently so containerized/CI environments work seamlessly
 * even when kernel vcan modules are unavailable.
 */
class CanTransport {
public:
    using FrameCallback = std::function<void(const struct can_frame&)>;

    CanTransport(std::string can_iface, uint16_t softcan_port);
    ~CanTransport();

    CanTransport(const CanTransport&) = delete;
    CanTransport& operator=(const CanTransport&) = delete;

    /** Opens available transports and starts the background receiver thread. */
    bool start(FrameCallback cb);

    /** Stops the receiver thread and closes all sockets cleanly. */
    void stop();

    bool is_socketcan_active() const { return socketcan_fd_ >= 0; }
    bool is_softcan_active() const { return softcan_fd_ >= 0; }
    uint16_t bound_softcan_port() const { return bound_softcan_port_; }
    uint64_t frames_received() const { return frames_received_.load(); }

    /** Utility helper for sending a 16-byte CAN frame over SoftCAN UDP (used by tests & tools). */
    static bool send_softcan_frame(const std::string& host, uint16_t port, const struct can_frame& frame);

private:
    int open_socketcan(const std::string& iface);
    int open_softcan_udp(uint16_t port, uint16_t& actual_port);
    void rx_loop();

    std::string can_iface_;
    uint16_t softcan_port_;
    uint16_t bound_softcan_port_ = 0;

    int socketcan_fd_ = -1;
    int softcan_fd_ = -1;

    std::atomic<bool> running_{false};
    std::atomic<uint64_t> frames_received_{0};
    FrameCallback callback_;
    std::thread rx_thread_;
};

} // namespace voltos
