# VoltOS — Ready-to-Use CV Highlights (AVES MT 2027 — R&D Track)

> All metrics below are directly backed by reproducible code, ONNX benchmark JSON, and automated test logs in this repository.

---

## English Version (ATS-Optimized)

**VoltOS — Embedded Linux Smart EV Cockpit OS, Edge AI & Companion App** *(Personal R&D Project | GitHub)*  
`C++17` · `Embedded Linux (SocketCAN / Buildroot / systemd)` · `Python` · `ONNX Runtime` · `React + TypeScript` · `React Native (Expo)`

- Architected a safety-separated **Embedded Linux Smart Cockpit** (`C++17` + `SocketCAN`/`SoftCAN` + `systemd` Watchdog) decoupling safety-critical telemetry from infotainment, achieving **`25.1 ms`** end-to-end BMS critical fault propagation and automatic safe fallback within `3.0 s` upon AI process failure.
- Engineered Vietnam-compliant EV firmware guards enforcing **Luật TTATGTĐB 2024** (SHA-256 signed vehicle class ceilings), **QCVN 14:2024** positive speedometer bias, **QCVN 31:2026/BXD** battery thermal/cell-imbalance protection, **Nghị định 168/2024** Motion Lock (`>5 km/h`), and **PDPL 2025** offline-only Edge AI.
- Trained and deployed two offline **ONNX Edge AI** models (**Smart Range Estimator** `0.83 km` MAE and **BMS Anomaly Detector** `0.9995` F1) totaling **`15.4 KB`** with **`0.034 ms`** p95 CPU latency for low-BOM two-wheeler SoCs.
- Built an automotive-grade **Web Kiosk Digital Cluster** (Auto Day/Night Mode, ISO 2575 tell-tales, Power/Regen SVG gauge) paired with a **React Native Companion App** featuring **Vehicle-ID + PIN** HMAC-scoped authentication, Google Maps Turn-by-Turn streaming with Hanoi LEZ alerts, and digital e-Warranty management—verified by **49/49 passing automated unit & E2E test cases**.

---

## Phiên bản Tiếng Việt

**VoltOS — Hệ điều hành Smart Cockpit Linux nhúng, Edge AI & Ứng dụng kết nối xe máy điện** *(Dự án R&D cá nhân | GitHub)*  
`C++17` · `Embedded Linux (SocketCAN / Buildroot / systemd)` · `Python` · `ONNX Runtime` · `React + TypeScript` · `React Native (Expo)`

- Thiết kế kiến trúc **Smart Cockpit chạy Linux nhúng** tách lớp an toàn (`C++17` + `SocketCAN`/`SoftCAN` + `Watchdog`), đạt độ trễ truyền cảnh báo lỗi pin khẩn cấp **`25.1 ms`** và tự động chuyển chế độ dự phòng an toàn sau `3 giây` nếu tiến trình AI gặp sự cố.
- Tích hợp tuân thủ pháp lý & quy chuẩn xe điện Việt Nam từ lõi hệ thống: khóa giới hạn công suất/tốc độ ký số SHA-256 (**Luật TTATGTĐB 2024**), hiệu chỉnh công-tơ-mét (**QCVN 14:2024**), bảo vệ quá nhiệt/lệch cell pin (**QCVN 31:2026/BXD**), tự khóa cài đặt khi đang lái (**Nghị định 168/2024**) và xử lý AI 100% offline (**Luật BVDLCN 2025**).
- Huấn luyện và triển khai 2 model **Edge AI chuẩn ONNX** (**Dự đoán quãng đường thực tế** MAE `0.83 km` và **Phát hiện bất thường Pin/BMS** F1 `0.9995`) với tổng dung lượng chỉ **`15.4 KB`** và độ trễ CPU p95 **`0.034 ms`**.
- Phát triển **Màn hình Web Kiosk giao diện ô tô** (Auto Day/Night Mode, đèn báo chuẩn ISO 2575) kết nối **React Native App** đăng nhập định danh theo **Vehicle-ID + PIN** (xác thực HMAC phân tách theo từng xe), truyền chỉ dẫn Google Maps Turn-by-Turn + cảnh báo vùng LEZ Hà Nội, sổ bảo hành điện tử; kiểm chứng tự động đạt **49/49 test case PASS** (Unit + E2E).
