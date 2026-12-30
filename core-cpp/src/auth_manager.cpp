#include "auth_manager.hpp"
#include "compliance_guard.hpp"
#include "json_util.hpp"

#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <openssl/crypto.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/rand.h>
#include <sstream>

namespace voltos {

namespace {

const char kB64Table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

std::string random_hex(size_t num_bytes) {
    std::vector<unsigned char> buf(num_bytes, 0);
    if (RAND_bytes(buf.data(), static_cast<int>(buf.size())) != 1) {
        // Fallback entropy if OpenSSL RAND_bytes fails
        auto now = std::chrono::steady_clock::now().time_since_epoch().count();
        for (size_t i = 0; i < buf.size(); ++i) {
            buf[i] = static_cast<unsigned char>((now >> ((i % 8) * 8)) ^ (i * 131U + 17U));
        }
    }
    std::string out;
    out.reserve(num_bytes * 2);
    char hex[3];
    for (unsigned char b : buf) {
        std::snprintf(hex, sizeof(hex), "%02x", static_cast<unsigned int>(b));
        out += hex;
    }
    return out;
}

} // namespace

AuthManager::AuthManager(int max_failed_attempts, int lockout_duration_sec, int token_ttl_sec)
    : max_failed_attempts_(max_failed_attempts),
      lockout_duration_sec_(lockout_duration_sec),
      token_ttl_sec_(token_ttl_sec) {
    unsigned char key[32];
    if (RAND_bytes(key, sizeof(key)) == 1) {
        hmac_secret_.assign(reinterpret_cast<const char*>(key), sizeof(key));
    } else {
        hmac_secret_ = "voltos_fallback_hmac_secret_key_2027_32b";
    }
}

int64_t AuthManager::current_epoch_sec() {
    auto now = std::chrono::system_clock::now();
    return std::chrono::duration_cast<std::chrono::seconds>(now.time_since_epoch()).count();
}

std::string AuthManager::hash_pin(const std::string& salt, const std::string& pin) {
    return ComplianceGuard::sha256_hex(salt + ":" + pin);
}

bool AuthManager::load_registry(const std::string& registry_path) {
    std::ifstream ifs(registry_path, std::ios::binary);
    if (!ifs.is_open()) {
        std::cerr << "[AUTH] Unable to open registry: " << registry_path << "\n";
        return false;
    }
    std::ostringstream oss;
    oss << ifs.rdbuf();

    JsonValue root;
    std::string err;
    if (!JsonValue::parse(oss.str(), root, &err) || !root.is_object()) {
        std::cerr << "[AUTH] Failed to parse vehicle_registry.json: " << err << "\n";
        return false;
    }

    const auto& vehicles = root.get("vehicles");
    if (!vehicles.is_array()) {
        std::cerr << "[AUTH] vehicle_registry.json missing 'vehicles' array\n";
        return false;
    }

    std::lock_guard<std::mutex> lock(mutex_);
    vehicles_.clear();

    for (const auto& v : vehicles.as_array()) {
        if (!v.is_object()) continue;
        VehicleRecord rec{};
        rec.vehicle_id          = v.get("vehicle_id").as_string();
        rec.vin                 = v.get("vin").as_string();
        rec.model_name          = v.get("model_name").as_string();
        rec.vehicle_class       = v.get("vehicle_class").as_string_or("ELECTRIC_MOPED");
        rec.owner_name          = v.get("owner_name").as_string();
        rec.legal_max_speed_kmh = static_cast<int>(v.get("legal_max_speed_kmh").as_int(50));
        rec.legal_max_power_w   = static_cast<int>(v.get("legal_max_power_w").as_int(4000));
        rec.pin_salt            = v.get("pin_salt").as_string();
        rec.pin_hash            = v.get("pin_hash").as_string();

        if (v.has("warranty") && v.get("warranty").is_object()) {
            const auto& w = v.get("warranty");
            rec.warranty.frame_no               = w.get("frame_no").as_string();
            rec.warranty.motor_no               = w.get("motor_no").as_string();
            rec.warranty.battery_serial         = w.get("battery_serial").as_string();
            rec.warranty.purchase_date          = w.get("purchase_date").as_string();
            rec.warranty.vehicle_warranty_until = w.get("vehicle_warranty_until").as_string();
            rec.warranty.battery_warranty_until = w.get("battery_warranty_until").as_string();
            rec.warranty.initial_odo_km         = w.get("initial_odo_km").as_double(0.0);

            if (w.has("service_history") && w.get("service_history").is_array()) {
                for (const auto& sh : w.get("service_history").as_array()) {
                    if (!sh.is_object()) continue;
                    ServiceRecord sr{};
                    sr.date           = sh.get("date").as_string();
                    sr.odo_km         = sh.get("odo_km").as_double(0.0);
                    sr.service_center = sh.get("service_center").as_string();
                    sr.summary        = sh.get("summary").as_string();
                    sr.technician     = sh.get("technician").as_string();
                    rec.warranty.service_history.push_back(std::move(sr));
                }
            }
        }

        if (!rec.vehicle_id.empty()) {
            vehicles_[rec.vehicle_id] = std::move(rec);
        }
    }
    return !vehicles_.empty();
}

LoginResult AuthManager::login(const std::string& vehicle_id, const std::string& pin, int64_t now_epoch_sec) {
    if (now_epoch_sec == 0) {
        now_epoch_sec = current_epoch_sec();
    }

    std::lock_guard<std::mutex> lock(mutex_);
    LoginResult res{};

    auto vit = vehicles_.find(vehicle_id);
    if (vit == vehicles_.end()) {
        res.http_status = 401;
        res.error = "INVALID_CREDENTIALS";
        res.attempts_remaining = 0;
        return res;
    }

    auto& state = lockouts_[vehicle_id];
    if (state.locked_until_sec > now_epoch_sec) {
        res.http_status = 429;
        res.error = "ACCOUNT_LOCKED";
        res.retry_after_sec = static_cast<int>(state.locked_until_sec - now_epoch_sec);
        return res;
    } else if (state.locked_until_sec > 0 && now_epoch_sec >= state.locked_until_sec) {
        // Lockout window elapsed; reset counter
        state.failed_attempts = 0;
        state.locked_until_sec = 0;
    }

    const VehicleRecord& rec = vit->second;
    const std::string computed_hash = hash_pin(rec.pin_salt, pin);
    const bool pin_ok = (computed_hash.size() == 64 && rec.pin_hash.size() == 64 &&
                         CRYPTO_memcmp(computed_hash.data(), rec.pin_hash.data(), 64) == 0);

    if (!pin_ok) {
        state.failed_attempts += 1;
        if (state.failed_attempts >= max_failed_attempts_) {
            state.locked_until_sec = now_epoch_sec + lockout_duration_sec_;
            res.http_status = 429;
            res.error = "ACCOUNT_LOCKED";
            res.attempts_remaining = 0;
            res.retry_after_sec = lockout_duration_sec_;
            return res;
        }
        res.http_status = 401;
        res.error = "INVALID_CREDENTIALS";
        res.attempts_remaining = max_failed_attempts_ - state.failed_attempts;
        return res;
    }

    // Success: reset failed attempts and issue scoped HMAC token
    state.failed_attempts = 0;
    state.locked_until_sec = 0;

    const int64_t exp = now_epoch_sec + token_ttl_sec_;
    std::string token = sign_token(vehicle_id, now_epoch_sec, exp);
    active_sessions_by_vehicle_[vehicle_id].insert(token);

    res.http_status = 200;
    res.token = std::move(token);
    res.expires_at = exp;
    res.vehicle = rec;
    return res;
}

TokenClaims AuthManager::verify_token(const std::string& token, int64_t now_epoch_sec) const {
    TokenClaims claims{};
    if (token.empty()) {
        return claims;
    }
    if (now_epoch_sec == 0) {
        now_epoch_sec = current_epoch_sec();
    }

    const size_t dot = token.find('.');
    if (dot == std::string::npos || dot == 0 || dot + 1 >= token.size() ||
        token.find('.', dot + 1) != std::string::npos) {
        return claims;
    }

    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (revoked_tokens_.find(token) != revoked_tokens_.end()) {
            return claims;
        }
    }

    const std::string payload_b64 = token.substr(0, dot);
    const std::string sig_b64 = token.substr(dot + 1);

    std::string provided_sig;
    if (!base64url_decode(sig_b64, provided_sig)) {
        return claims;
    }

    const std::string expected_sig = hmac_sha256_raw(payload_b64);
    if (provided_sig.size() != expected_sig.size() || expected_sig.empty() ||
        CRYPTO_memcmp(provided_sig.data(), expected_sig.data(), expected_sig.size()) != 0) {
        return claims;
    }

    std::string payload_json_str;
    if (!base64url_decode(payload_b64, payload_json_str)) {
        return claims;
    }

    JsonValue payload;
    if (!JsonValue::parse(payload_json_str, payload) || !payload.is_object()) {
        return claims;
    }

    const std::string vid = payload.get("vehicle_id").as_string();
    const int64_t iat = payload.get("iat").as_int(0);
    const int64_t exp = payload.get("exp").as_int(0);
    if (vid.empty() || exp <= now_epoch_sec) {
        return claims;
    }

    claims.valid = true;
    claims.vehicle_id = vid;
    claims.issued_at = iat;
    claims.expires_at = exp;
    return claims;
}

AuthCheckResult AuthManager::authorize(const std::string& token,
                                       const std::string& target_vehicle_id,
                                       int64_t now_epoch_sec) const {
    AuthCheckResult out{};
    TokenClaims claims = verify_token(token, now_epoch_sec);
    if (!claims.valid) {
        out.http_status = 401;
        out.error = "UNAUTHORIZED";
        return out;
    }
    if (!target_vehicle_id.empty() && claims.vehicle_id != target_vehicle_id) {
        out.http_status = 403;
        out.error = "VEHICLE_SCOPE_MISMATCH";
        out.claims = std::move(claims);
        return out;
    }
    out.http_status = 200;
    out.claims = std::move(claims);
    return out;
}

bool AuthManager::revoke_token(const std::string& token) {
    TokenClaims claims = verify_token(token);
    if (!claims.valid) {
        return false;
    }
    std::lock_guard<std::mutex> lock(mutex_);
    revoked_tokens_.insert(token);
    auto it = active_sessions_by_vehicle_.find(claims.vehicle_id);
    if (it != active_sessions_by_vehicle_.end()) {
        it->second.erase(token);
    }
    return true;
}

bool AuthManager::get_vehicle(const std::string& vehicle_id, VehicleRecord& out) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = vehicles_.find(vehicle_id);
    if (it == vehicles_.end()) {
        return false;
    }
    out = it->second;
    return true;
}

std::vector<VehicleRecord> AuthManager::all_vehicles() const {
    std::lock_guard<std::mutex> lock(mutex_);
    std::vector<VehicleRecord> list;
    list.reserve(vehicles_.size());
    for (const auto& kv : vehicles_) {
        list.push_back(kv.second);
    }
    return list;
}

bool AuthManager::has_active_session(const std::string& vehicle_id) const {
    std::lock_guard<std::mutex> lock(mutex_);
    auto it = active_sessions_by_vehicle_.find(vehicle_id);
    return it != active_sessions_by_vehicle_.end() && !it->second.empty();
}

std::string AuthManager::sign_token(const std::string& vehicle_id, int64_t iat, int64_t exp) const {
    JsonValue payload = JsonValue::make_object();
    payload["vehicle_id"] = vehicle_id;
    payload["iat"] = iat;
    payload["exp"] = exp;
    payload["jti"] = random_hex(8);

    std::string payload_b64 = base64url_encode(payload.dump());
    std::string sig_raw = hmac_sha256_raw(payload_b64);
    std::string sig_b64 = base64url_encode(sig_raw);
    return payload_b64 + "." + sig_b64;
}

std::string AuthManager::hmac_sha256_raw(const std::string& data) const {
    unsigned char result[EVP_MAX_MD_SIZE];
    unsigned int result_len = 0;
    unsigned char* ok = HMAC(EVP_sha256(),
                             hmac_secret_.data(),
                             static_cast<int>(hmac_secret_.size()),
                             reinterpret_cast<const unsigned char*>(data.data()),
                             data.size(),
                             result,
                             &result_len);
    if (!ok || result_len == 0) {
        return {};
    }
    return std::string(reinterpret_cast<const char*>(result), result_len);
}

std::string AuthManager::base64url_encode(const std::string& input) {
    std::string out;
    out.reserve(((input.size() + 2) / 3) * 4);
    uint32_t val = 0;
    int valb = -6;
    for (unsigned char c : input) {
        val = (val << 8U) + c;
        valb += 8;
        while (valb >= 0) {
            out.push_back(kB64Table[(val >> valb) & 0x3FU]);
            valb -= 6;
        }
    }
    if (valb > -6) {
        out.push_back(kB64Table[((val << 8U) >> (valb + 8)) & 0x3FU]);
    }
    return out;
}

bool AuthManager::base64url_decode(const std::string& input, std::string& output) {
    std::vector<int> T(256, -1);
    for (int i = 0; i < 64; ++i) {
        T[static_cast<unsigned char>(kB64Table[i])] = i;
    }
    output.clear();
    uint32_t val = 0;
    int valb = -8;
    for (unsigned char c : input) {
        if (c == '=') break;
        int d = T[c];
        if (d == -1) return false;
        val = (val << 6U) + static_cast<uint32_t>(d);
        valb += 6;
        if (valb >= 0) {
            output.push_back(static_cast<char>((val >> valb) & 0xFFU));
            valb -= 8;
        }
    }
    return true;
}

} // namespace voltos
