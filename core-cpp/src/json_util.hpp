#pragma once

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <iomanip>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <variant>
#include <vector>

namespace voltos {

/**
 * Lightweight self-contained JSON value type for embedded C++17.
 * Supports null, bool, int64, double, string, array, and object with zero external dependencies.
 */
class JsonValue {
public:
    using Array = std::vector<JsonValue>;
    using Object = std::map<std::string, JsonValue>;

    enum class Type { Null, Bool, Int, Double, String, Array, Object };

    JsonValue() : type_(Type::Null), data_(std::monostate{}) {}
    JsonValue(std::nullptr_t) : type_(Type::Null), data_(std::monostate{}) {}
    JsonValue(bool v) : type_(Type::Bool), data_(v) {}
    JsonValue(int v) : type_(Type::Int), data_(static_cast<int64_t>(v)) {}
    JsonValue(int64_t v) : type_(Type::Int), data_(v) {}
    JsonValue(uint32_t v) : type_(Type::Int), data_(static_cast<int64_t>(v)) {}
    JsonValue(double v) : type_(Type::Double), data_(v) {}
    JsonValue(const char* v) : type_(Type::String), data_(std::string(v ? v : "")) {}
    JsonValue(std::string v) : type_(Type::String), data_(std::move(v)) {}
    JsonValue(Array v) : type_(Type::Array), data_(std::move(v)) {}
    JsonValue(Object v) : type_(Type::Object), data_(std::move(v)) {}

    static JsonValue make_object() { return JsonValue(Object{}); }
    static JsonValue make_array() { return JsonValue(Array{}); }

    Type type() const { return type_; }
    bool is_null() const { return type_ == Type::Null; }
    bool is_bool() const { return type_ == Type::Bool; }
    bool is_int() const { return type_ == Type::Int; }
    bool is_double() const { return type_ == Type::Double; }
    bool is_number() const { return type_ == Type::Int || type_ == Type::Double; }
    bool is_string() const { return type_ == Type::String; }
    bool is_array() const { return type_ == Type::Array; }
    bool is_object() const { return type_ == Type::Object; }

    bool as_bool(bool def = false) const {
        if (type_ == Type::Bool) return std::get<bool>(data_);
        return def;
    }

    int64_t as_int(int64_t def = 0) const {
        if (type_ == Type::Int) return std::get<int64_t>(data_);
        if (type_ == Type::Double) return static_cast<int64_t>(std::get<double>(data_));
        return def;
    }

    double as_double(double def = 0.0) const {
        if (type_ == Type::Double) return std::get<double>(data_);
        if (type_ == Type::Int) return static_cast<double>(std::get<int64_t>(data_));
        return def;
    }

    const std::string& as_string() const {
        static const std::string empty;
        if (type_ == Type::String) return std::get<std::string>(data_);
        return empty;
    }

    std::string as_string_or(const std::string& def) const {
        if (type_ == Type::String) return std::get<std::string>(data_);
        return def;
    }

    const Array& as_array() const {
        static const Array empty;
        if (type_ == Type::Array) return std::get<Array>(data_);
        return empty;
    }

    Array& as_array_mut() {
        if (type_ != Type::Array) {
            type_ = Type::Array;
            data_ = Array{};
        }
        return std::get<Array>(data_);
    }

    const Object& as_object() const {
        static const Object empty;
        if (type_ == Type::Object) return std::get<Object>(data_);
        return empty;
    }

    Object& as_object_mut() {
        if (type_ != Type::Object) {
            type_ = Type::Object;
            data_ = Object{};
        }
        return std::get<Object>(data_);
    }

    bool has(const std::string& key) const {
        if (type_ != Type::Object) return false;
        const auto& obj = std::get<Object>(data_);
        return obj.find(key) != obj.end();
    }

    const JsonValue& get(const std::string& key) const {
        static const JsonValue null_val;
        if (type_ != Type::Object) return null_val;
        const auto& obj = std::get<Object>(data_);
        auto it = obj.find(key);
        return (it != obj.end()) ? it->second : null_val;
    }

    JsonValue& operator[](const std::string& key) {
        return as_object_mut()[key];
    }

    void push_back(JsonValue val) {
        as_array_mut().push_back(std::move(val));
    }

    std::string dump() const {
        std::string out;
        dump_into(out);
        return out;
    }

    static std::string escape_string(const std::string& s) {
        std::string out;
        out.reserve(s.size() + 2);
        out.push_back('"');
        for (unsigned char c : s) {
            switch (c) {
                case '"': out += "\\\""; break;
                case '\\': out += "\\\\"; break;
                case '\b': out += "\\b"; break;
                case '\f': out += "\\f"; break;
                case '\n': out += "\\n"; break;
                case '\r': out += "\\r"; break;
                case '\t': out += "\\t"; break;
                default:
                    if (c < 0x20) {
                        char buf[8];
                        std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned int>(c));
                        out += buf;
                    } else {
                        out.push_back(static_cast<char>(c));
                    }
                    break;
            }
        }
        out.push_back('"');
        return out;
    }

    static bool parse(const std::string& input, JsonValue& out, std::string* err = nullptr) {
        size_t pos = 0;
        skip_ws(input, pos);
        if (!parse_value(input, pos, out, err)) {
            return false;
        }
        skip_ws(input, pos);
        if (pos != input.size()) {
            if (err) *err = "Trailing characters after JSON value";
            return false;
        }
        return true;
    }

private:
    Type type_;
    std::variant<std::monostate, bool, int64_t, double, std::string, Array, Object> data_;

    void dump_into(std::string& out) const {
        switch (type_) {
            case Type::Null:
                out += "null";
                break;
            case Type::Bool:
                out += std::get<bool>(data_) ? "true" : "false";
                break;
            case Type::Int:
                out += std::to_string(std::get<int64_t>(data_));
                break;
            case Type::Double: {
                double d = std::get<double>(data_);
                if (!std::isfinite(d)) {
                    out += "0.0";
                } else {
                    std::ostringstream oss;
                    oss << std::setprecision(10) << d;
                    std::string s = oss.str();
                    if (s.find('.') == std::string::npos && s.find('e') == std::string::npos &&
                        s.find('E') == std::string::npos) {
                        s += ".0";
                    }
                    out += s;
                }
                break;
            }
            case Type::String:
                out += escape_string(std::get<std::string>(data_));
                break;
            case Type::Array: {
                out.push_back('[');
                const auto& arr = std::get<Array>(data_);
                for (size_t i = 0; i < arr.size(); ++i) {
                    if (i > 0) out.push_back(',');
                    arr[i].dump_into(out);
                }
                out.push_back(']');
                break;
            }
            case Type::Object: {
                out.push_back('{');
                const auto& obj = std::get<Object>(data_);
                bool first = true;
                for (const auto& kv : obj) {
                    if (!first) out.push_back(',');
                    first = false;
                    out += escape_string(kv.first);
                    out.push_back(':');
                    kv.second.dump_into(out);
                }
                out.push_back('}');
                break;
            }
        }
    }

    static void skip_ws(const std::string& s, size_t& pos) {
        while (pos < s.size() &&
               (s[pos] == ' ' || s[pos] == '\t' || s[pos] == '\r' || s[pos] == '\n')) {
            ++pos;
        }
    }

    static bool parse_value(const std::string& s, size_t& pos, JsonValue& out, std::string* err) {
        skip_ws(s, pos);
        if (pos >= s.size()) {
            if (err) *err = "Unexpected end of JSON";
            return false;
        }
        char c = s[pos];
        if (c == '{') return parse_object(s, pos, out, err);
        if (c == '[') return parse_array(s, pos, out, err);
        if (c == '"') {
            std::string str;
            if (!parse_string(s, pos, str, err)) return false;
            out = JsonValue(std::move(str));
            return true;
        }
        if (c == 't' && s.compare(pos, 4, "true") == 0) {
            pos += 4;
            out = JsonValue(true);
            return true;
        }
        if (c == 'f' && s.compare(pos, 5, "false") == 0) {
            pos += 5;
            out = JsonValue(false);
            return true;
        }
        if (c == 'n' && s.compare(pos, 4, "null") == 0) {
            pos += 4;
            out = JsonValue(nullptr);
            return true;
        }
        if (c == '-' || (c >= '0' && c <= '9')) {
            return parse_number(s, pos, out, err);
        }
        if (err) *err = std::string("Unexpected token in JSON at pos ") + std::to_string(pos);
        return false;
    }

    static bool parse_string(const std::string& s, size_t& pos, std::string& out, std::string* err) {
        if (pos >= s.size() || s[pos] != '"') {
            if (err) *err = "Expected '\"'";
            return false;
        }
        ++pos;
        out.clear();
        while (pos < s.size()) {
            char c = s[pos++];
            if (c == '"') return true;
            if (c == '\\') {
                if (pos >= s.size()) {
                    if (err) *err = "Unterminated escape";
                    return false;
                }
                char esc = s[pos++];
                switch (esc) {
                    case '"': out.push_back('"'); break;
                    case '\\': out.push_back('\\'); break;
                    case '/': out.push_back('/'); break;
                    case 'b': out.push_back('\b'); break;
                    case 'f': out.push_back('\f'); break;
                    case 'n': out.push_back('\n'); break;
                    case 'r': out.push_back('\r'); break;
                    case 't': out.push_back('\t'); break;
                    case 'u': {
                        if (pos + 4 > s.size()) {
                            if (err) *err = "Invalid unicode escape";
                            return false;
                        }
                        unsigned int code = 0;
                        for (int i = 0; i < 4; ++i) {
                            char hc = s[pos++];
                            code <<= 4;
                            if (hc >= '0' && hc <= '9') code |= static_cast<unsigned int>(hc - '0');
                            else if (hc >= 'a' && hc <= 'f') code |= static_cast<unsigned int>(hc - 'a' + 10);
                            else if (hc >= 'A' && hc <= 'F') code |= static_cast<unsigned int>(hc - 'A' + 10);
                            else {
                                if (err) *err = "Invalid hex digit in \\u escape";
                                return false;
                            }
                        }
                        if (code <= 0x7F) {
                            out.push_back(static_cast<char>(code));
                        } else if (code <= 0x7FF) {
                            out.push_back(static_cast<char>(0xC0 | ((code >> 6) & 0x1F)));
                            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
                        } else {
                            out.push_back(static_cast<char>(0xE0 | ((code >> 12) & 0x0F)));
                            out.push_back(static_cast<char>(0x80 | ((code >> 6) & 0x3F)));
                            out.push_back(static_cast<char>(0x80 | (code & 0x3F)));
                        }
                        break;
                    }
                    default:
                        if (err) *err = "Invalid escape sequence";
                        return false;
                }
            } else {
                out.push_back(c);
            }
        }
        if (err) *err = "Unterminated string";
        return false;
    }

    static bool parse_number(const std::string& s, size_t& pos, JsonValue& out, std::string* err) {
        size_t start = pos;
        bool is_float = false;
        if (s[pos] == '-') ++pos;
        if (pos >= s.size() || s[pos] < '0' || s[pos] > '9') {
            if (err) *err = "Invalid number";
            return false;
        }
        while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
        if (pos < s.size() && s[pos] == '.') {
            is_float = true;
            ++pos;
            if (pos >= s.size() || s[pos] < '0' || s[pos] > '9') {
                if (err) *err = "Invalid decimal number";
                return false;
            }
            while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
        }
        if (pos < s.size() && (s[pos] == 'e' || s[pos] == 'E')) {
            is_float = true;
            ++pos;
            if (pos < s.size() && (s[pos] == '+' || s[pos] == '-')) ++pos;
            if (pos >= s.size() || s[pos] < '0' || s[pos] > '9') {
                if (err) *err = "Invalid exponent";
                return false;
            }
            while (pos < s.size() && s[pos] >= '0' && s[pos] <= '9') ++pos;
        }
        std::string token = s.substr(start, pos - start);
        try {
            if (is_float) {
                out = JsonValue(std::stod(token));
            } else {
                out = JsonValue(static_cast<int64_t>(std::stoll(token)));
            }
            return true;
        } catch (...) {
            if (err) *err = "Number out of range";
            return false;
        }
    }

    static bool parse_array(const std::string& s, size_t& pos, JsonValue& out, std::string* err) {
        ++pos; // '['
        Array arr;
        skip_ws(s, pos);
        if (pos < s.size() && s[pos] == ']') {
            ++pos;
            out = JsonValue(std::move(arr));
            return true;
        }
        while (pos < s.size()) {
            JsonValue elem;
            if (!parse_value(s, pos, elem, err)) return false;
            arr.push_back(std::move(elem));
            skip_ws(s, pos);
            if (pos < s.size() && s[pos] == ',') {
                ++pos;
                continue;
            }
            if (pos < s.size() && s[pos] == ']') {
                ++pos;
                out = JsonValue(std::move(arr));
                return true;
            }
            if (err) *err = "Expected ',' or ']' in array";
            return false;
        }
        if (err) *err = "Unterminated array";
        return false;
    }

    static bool parse_object(const std::string& s, size_t& pos, JsonValue& out, std::string* err) {
        ++pos; // '{'
        Object obj;
        skip_ws(s, pos);
        if (pos < s.size() && s[pos] == '}') {
            ++pos;
            out = JsonValue(std::move(obj));
            return true;
        }
        while (pos < s.size()) {
            skip_ws(s, pos);
            std::string key;
            if (!parse_string(s, pos, key, err)) return false;
            skip_ws(s, pos);
            if (pos >= s.size() || s[pos] != ':') {
                if (err) *err = "Expected ':' after object key";
                return false;
            }
            ++pos;
            JsonValue val;
            if (!parse_value(s, pos, val, err)) return false;
            obj[std::move(key)] = std::move(val);
            skip_ws(s, pos);
            if (pos < s.size() && s[pos] == ',') {
                ++pos;
                continue;
            }
            if (pos < s.size() && s[pos] == '}') {
                ++pos;
                out = JsonValue(std::move(obj));
                return true;
            }
            if (err) *err = "Expected ',' or '}' in object";
            return false;
        }
        if (err) *err = "Unterminated object";
        return false;
    }
};

} // namespace voltos
