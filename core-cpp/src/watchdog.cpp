#include "watchdog.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>

namespace voltos {

Watchdog::Watchdog(int64_t timeout_ms) : timeout_ms_(timeout_ms) {}

int64_t Watchdog::now_steady_ms() {
    auto now = std::chrono::steady_clock::now();
    return std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count();
}

void Watchdog::record_heartbeat(int64_t now_ms) {
    if (now_ms == 0) {
        now_ms = now_steady_ms();
    }
    std::lock_guard<std::mutex> lock(mutex_);
    has_heartbeat_ = true;
    last_heartbeat_ms_ = now_ms;
}

WatchdogStatus Watchdog::evaluate(int64_t now_ms) const {
    if (now_ms == 0) {
        now_ms = now_steady_ms();
    }
    std::lock_guard<std::mutex> lock(mutex_);
    WatchdogStatus st{};
    if (!has_heartbeat_) {
        st.ai_status = "DEGRADED";
        st.fallback_active = true;
        st.ms_since_heartbeat = -1;
        return st;
    }

    int64_t elapsed = now_ms - last_heartbeat_ms_;
    if (elapsed < 0) {
        elapsed = 0;
    }
    st.ms_since_heartbeat = elapsed;
    if (elapsed > timeout_ms_) {
        st.ai_status = "DEGRADED";
        st.fallback_active = true;
    } else {
        st.ai_status = "LIVE";
        st.fallback_active = false;
    }
    return st;
}

double Watchdog::compute_linear_range_km(double soc_pct, double nominal_range_km, RideMode mode) {
    const double clamped_soc = std::clamp(soc_pct, 0.0, 100.0);
    double mode_factor = 1.0;
    switch (mode) {
        case RideMode::ECO:    mode_factor = 1.05; break;
        case RideMode::NORMAL: mode_factor = 1.00; break;
        case RideMode::SPORT:  mode_factor = 0.85; break;
    }
    const double raw = (clamped_soc / 100.0) * nominal_range_km * mode_factor;
    return std::round(raw * 10.0) / 10.0;
}

} // namespace voltos
