#!/usr/bin/env bash
# VoltOS Embedded Linux — Hardened Automotive Fullscreen Kiosk Launcher
# Waits for voltos_core health check and starts Chromium in locked 1024x600 kiosk mode.

set -euo pipefail

CORE_URL="${VOLTOS_CORE_URL:-http://127.0.0.1:8080}"
KIOSK_URL="${VOLTOS_KIOSK_URL:-http://127.0.0.1:5173}"
WAIT_SECONDS="${VOLTOS_CORE_WAIT_SEC:-15}"

echo "[VOLTOS-KIOSK] Waiting for VoltOS Core at ${CORE_URL}/api/v1/health ..."
elapsed=0
while [[ "${elapsed}" -lt "${WAIT_SECONDS}" ]]; do
    if command -v curl >/dev/null 2>&1; then
        if curl -fsS --max-time 1 "${CORE_URL}/api/v1/health" >/dev/null 2>&1; then
            echo "[VOLTOS-KIOSK] VoltOS Core is healthy."
            break
        fi
    fi
    sleep 1
    elapsed=$((elapsed + 1))
done

BROWSER=""
for candidate in chromium chromium-browser google-chrome; do
    if command -v "${candidate}" >/dev/null 2>&1; then
        BROWSER="${candidate}"
        break
    fi
done

if [[ -z "${BROWSER}" ]]; then
    echo "[VOLTOS-KIOSK] ERROR: No Chromium/Chrome binary found on PATH." >&2
    exit 1
fi

echo "[VOLTOS-KIOSK] Launching ${BROWSER} in automotive kiosk mode -> ${KIOSK_URL}"
exec "${BROWSER}" \
    --kiosk \
    --noerrdialogs \
    --disable-infobars \
    --disable-session-crashed-bubble \
    --disable-features=TranslateUI \
    --disable-pinch \
    --overscroll-history-navigation=0 \
    --check-for-update-interval=31536000 \
    --window-size=1024,600 \
    --app="${KIOSK_URL}"
