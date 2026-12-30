#!/usr/bin/env bash
# VoltOS Embedded Linux — Virtual SocketCAN (vcan0) Setup Script
# Creates and brings up vcan0 idempotently for local ECU/BMS simulation & HIL testing.

set -euo pipefail

IFACE="${1:-vcan0}"

if ! command -v ip >/dev/null 2>&1; then
    echo "[VOLTOS-VCAN] ERROR: 'ip' (iproute2) command not found." >&2
    exit 1
fi

if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    echo "[VOLTOS-VCAN] Root privileges are required to configure SocketCAN interface '${IFACE}'." >&2
    echo "[VOLTOS-VCAN] Run with sudo, or use VoltOS SoftCAN UDP fallback on port 9555." >&2
    exit 1
fi

if ! lsmod 2>/dev/null | grep -q '^vcan'; then
    if ! modprobe vcan 2>/dev/null; then
        echo "[VOLTOS-VCAN] WARNING: Kernel module 'vcan' unavailable in this environment." >&2
        echo "[VOLTOS-VCAN] VoltOS Core will automatically operate over SoftCAN UDP (port 9555)." >&2
        exit 1
    fi
fi

if ip link show "${IFACE}" >/dev/null 2>&1; then
    echo "[VOLTOS-VCAN] Interface '${IFACE}' already exists; ensuring link is UP."
else
    ip link add dev "${IFACE}" type vcan
    echo "[VOLTOS-VCAN] Created virtual CAN interface '${IFACE}'."
fi

ip link set up "${IFACE}"
echo "[VOLTOS-VCAN] SocketCAN interface '${IFACE}' is UP and ready."
ip -details link show "${IFACE}"
