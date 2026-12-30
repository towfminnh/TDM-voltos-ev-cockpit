#pragma once

#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <unordered_set>
#include <vector>

namespace voltos {

struct ServiceRecord {
    std::string date;
    double odo_km = 0.0;
    std::string service_center;
    std::string summary;
    std::string technician;
};

struct WarrantyInfo {
    std::string frame_no;
    std::string motor_no;
    std::string battery_serial;
    std::string purchase_date;
    std::string vehicle_warranty_until;
    std::string battery_warranty_until;
    double initial_odo_km = 0.0;
    std::vector<ServiceRecord> service_history;
};

struct VehicleRecord {
    std::string vehicle_id;
    std::string vin;
    std::string model_name;
    std::string vehicle_class;
    std::string owner_name;
    int legal_max_speed_kmh = 50;
    int legal_max_power_w = 4000;
    std::string pin_salt;
    std::string pin_hash;
    WarrantyInfo warranty;
};

struct LoginResult {
    int http_status = 401;
    std::string error;
    int attempts_remaining = 0;
    int retry_after_sec = 0;
    std::string token;
    int64_t expires_at = 0;
    VehicleRecord vehicle{};
};

struct TokenClaims {
    bool valid = false;
    std::string vehicle_id;
    int64_t issued_at = 0;
    int64_t expires_at = 0;
};

struct AuthCheckResult {
    int http_status = 401;
    std::string error;
    TokenClaims claims{};
};

/**
 * Vehicle-ID Authentication & Scoped HMAC-SHA256 Session Manager.
 * - Verifies salted SHA-256 PIN hashes from config/vehicle_registry.json
 * - Enforces 5-attempt brute-force lockout (30s default cooldown -> HTTP 429)
 * - Issues & validates HMAC-SHA256 bearer tokens scoped strictly to vehicle_id
 * - Supports immediate logout token revocation and cross-vehicle 403 isolation
 */
class AuthManager {
public:
    AuthManager(int max_failed_attempts = 5, int lockout_duration_sec = 30, int token_ttl_sec = 86400);

    /** Loads vehicles and salted PIN hashes from config/vehicle_registry.json. */
    bool load_registry(const std::string& registry_path);

    /** Authenticates vehicle_id + pin; now_epoch_sec=0 uses current system wall time. */
    LoginResult login(const std::string& vehicle_id, const std::string& pin, int64_t now_epoch_sec = 0);

    /** Verifies HMAC signature, expiry, and revocation status of a bearer token. */
    TokenClaims verify_token(const std::string& token, int64_t now_epoch_sec = 0) const;

    /**
     * Authorizes a request targeting target_vehicle_id (if non-empty).
     * Returns 200 on success, 401 on invalid/missing/revoked token, 403 on VEHICLE_SCOPE_MISMATCH.
     */
    AuthCheckResult authorize(const std::string& token,
                              const std::string& target_vehicle_id,
                              int64_t now_epoch_sec = 0) const;

    /** Revokes an active bearer token immediately (logout). */
    bool revoke_token(const std::string& token);

    /** Looks up a registered vehicle by vehicle_id. */
    bool get_vehicle(const std::string& vehicle_id, VehicleRecord& out) const;

    /** Returns all registered vehicles. */
    std::vector<VehicleRecord> all_vehicles() const;

    /** True if at least one active session exists for the given vehicle_id. */
    bool has_active_session(const std::string& vehicle_id) const;

    /** Computes salted SHA-256 hex digest of "<salt>:<pin>". */
    static std::string hash_pin(const std::string& salt, const std::string& pin);

    static int64_t current_epoch_sec();

private:
    struct LockoutState {
        int failed_attempts = 0;
        int64_t locked_until_sec = 0;
    };

    std::string sign_token(const std::string& vehicle_id, int64_t iat, int64_t exp) const;
    std::string hmac_sha256_raw(const std::string& data) const;

    static std::string base64url_encode(const std::string& input);
    static bool base64url_decode(const std::string& input, std::string& output);

    int max_failed_attempts_;
    int lockout_duration_sec_;
    int token_ttl_sec_;
    std::string hmac_secret_;

    mutable std::mutex mutex_;
    std::map<std::string, VehicleRecord> vehicles_;
    std::map<std::string, LockoutState> lockouts_;
    std::unordered_set<std::string> revoked_tokens_;
    std::map<std::string, std::unordered_set<std::string>> active_sessions_by_vehicle_;
};

} // namespace voltos
