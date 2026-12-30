#include "can_transport.hpp"

#include <arpa/inet.h>
#include <cstring>
#include <iostream>
#include <linux/can/raw.h>
#include <net/if.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <unistd.h>
#include <vector>

namespace voltos {

CanTransport::CanTransport(std::string can_iface, uint16_t softcan_port)
    : can_iface_(std::move(can_iface)), softcan_port_(softcan_port) {}

CanTransport::~CanTransport() {
    stop();
}

int CanTransport::open_socketcan(const std::string& iface) {
    if (iface.empty() || iface == "none") {
        return -1;
    }
    int fd = ::socket(PF_CAN, SOCK_RAW, CAN_RAW);
    if (fd < 0) {
        return -1;
    }
    struct ifreq ifr{};
    std::strncpy(ifr.ifr_name, iface.c_str(), IFNAMSIZ - 1);
    if (::ioctl(fd, SIOCGIFINDEX, &ifr) < 0) {
        ::close(fd);
        return -1;
    }
    struct sockaddr_can addr{};
    addr.can_family = AF_CAN;
    addr.can_ifindex = ifr.ifr_ifindex;
    if (::bind(fd, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) < 0) {
        ::close(fd);
        return -1;
    }
    return fd;
}

int CanTransport::open_softcan_udp(uint16_t port, uint16_t& actual_port) {
    int fd = ::socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) {
        return -1;
    }
    int reuse = 1;
    ::setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &reuse, sizeof(reuse));

    struct sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = INADDR_ANY;
    addr.sin_port = htons(port);

    if (::bind(fd, reinterpret_cast<struct sockaddr*>(&addr), sizeof(addr)) < 0) {
        ::close(fd);
        return -1;
    }

    struct sockaddr_in bound{};
    socklen_t len = sizeof(bound);
    if (::getsockname(fd, reinterpret_cast<struct sockaddr*>(&bound), &len) == 0) {
        actual_port = ntohs(bound.sin_port);
    } else {
        actual_port = port;
    }
    return fd;
}

bool CanTransport::start(FrameCallback cb) {
    if (running_.load()) {
        return true;
    }
    callback_ = std::move(cb);

    socketcan_fd_ = open_socketcan(can_iface_);
    softcan_fd_ = open_softcan_udp(softcan_port_, bound_softcan_port_);

    if (socketcan_fd_ < 0 && softcan_fd_ < 0) {
        std::cerr << "[CAN] Failed to open both SocketCAN (" << can_iface_
                  << ") and SoftCAN UDP (:" << softcan_port_ << ")\n";
        return false;
    }

    running_.store(true);
    rx_thread_ = std::thread(&CanTransport::rx_loop, this);
    return true;
}

void CanTransport::stop() {
    running_.store(false);
    if (rx_thread_.joinable()) {
        rx_thread_.join();
    }
    if (socketcan_fd_ >= 0) {
        ::close(socketcan_fd_);
        socketcan_fd_ = -1;
    }
    if (softcan_fd_ >= 0) {
        ::close(softcan_fd_);
        softcan_fd_ = -1;
    }
}

void CanTransport::rx_loop() {
    std::vector<struct pollfd> fds;
    if (socketcan_fd_ >= 0) {
        fds.push_back(pollfd{socketcan_fd_, POLLIN, 0});
    }
    if (softcan_fd_ >= 0) {
        fds.push_back(pollfd{softcan_fd_, POLLIN, 0});
    }

    while (running_.load()) {
        for (auto& pfd : fds) {
            pfd.revents = 0;
        }
        int ret = ::poll(fds.data(), static_cast<nfds_t>(fds.size()), 100);
        if (ret <= 0) {
            continue;
        }
        for (const auto& pfd : fds) {
            if ((pfd.revents & POLLIN) == 0) {
                continue;
            }
            struct can_frame frame{};
            ssize_t n = ::recv(pfd.fd, &frame, sizeof(frame), 0);
            if (n == static_cast<ssize_t>(sizeof(struct can_frame))) {
                frames_received_.fetch_add(1);
                if (callback_) {
                    callback_(frame);
                }
            }
        }
    }
}

bool CanTransport::send_softcan_frame(const std::string& host, uint16_t port, const struct can_frame& frame) {
    int fd = ::socket(AF_INET, SOCK_DGRAM, 0);
    if (fd < 0) {
        return false;
    }
    struct sockaddr_in dst{};
    dst.sin_family = AF_INET;
    dst.sin_port = htons(port);
    if (::inet_pton(AF_INET, host.c_str(), &dst.sin_addr) != 1) {
        ::close(fd);
        return false;
    }
    ssize_t sent = ::sendto(fd, &frame, sizeof(frame), 0,
                            reinterpret_cast<const struct sockaddr*>(&dst), sizeof(dst));
    ::close(fd);
    return sent == static_cast<ssize_t>(sizeof(frame));
}

} // namespace voltos
