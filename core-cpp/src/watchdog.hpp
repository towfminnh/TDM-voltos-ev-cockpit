#pragma once

#include "can_protocol.hpp"

#include <cstdint>
#include <mutex>
#include <string>

namespace voltos {

struct WatchdogStatus {
    std::string ai_status = "DEGRADED"; // "LIVE" | "DEGRADED"
    bool fallback_active = true;
    int64_t ms_since_heartbeat = -1;
};

/**
 * Edge AI Process Watchdog (3000ms heartbeat timeout).
 * - Monitors AI inference daemon heartbeats via POST /api/v1/internal/ai-update
 * - Transitions to DEGRADED + deterministic linear range fallback if elapsed > timeout_ms
 * - Automatically restores LIVE status as soon as heartbeats resume
 */
class Watchdog {
public:
    explicit Watchdog(int64_t timeout_ms = 3000);

    /** Records an AI heartbeat timestamp (ms, steady clock). */
    void record_heartbeat(int64_t now_ms = 0);

    /** Evaluates current watchdog state at now_ms (0 = current steady clock). */
    WatchdogStatus evaluate(int64_t now_ms = 0) const;

    /**
     * Deterministic safe fallback range estimator:
     * linear_range_km = (soc_pct / 100.0) * nominal_range_km * mode_factor
     * where ECO=1.05, NORMAL=1.00, SPORT=0.85.
     */
    static double compute_linear_range_km(double soc_pct, double nominal_range_km, RideMode mode);

    static int64_t now_steady_ms();

private:
    int64_t timeout_ms_;
    mutable std::mutex mutex_;
    bool has_heartbeat_ = false;
    int64_t last_heartbeat_ms_ = 0;
};

} // namespace voltos
