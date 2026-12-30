import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createDefaultTelemetrySnapshot,
  LocalCockpitSimulator,
} from '../services/localSimulator';
import type {
  ConnectionStatus,
  SimControlPayload,
  TelemetrySnapshot,
} from '../types/telemetry';

export interface UseCockpitTelemetryOptions {
  wsUrl?: string;
  apiBaseUrl?: string;
  /** Optional static or controlled snapshot for deterministic tests */
  initialSnapshot?: TelemetrySnapshot;
  /** Disable network connections (useful for unit tests) */
  disableNetwork?: boolean;
}

export interface UseCockpitTelemetryResult {
  telemetry: TelemetrySnapshot;
  connectionStatus: ConnectionStatus;
  sendSimControl: (patch: SimControlPayload) => Promise<void>;
}

const DEFAULT_WS_URL =
  import.meta.env.VITE_WS_URL ?? 'ws://localhost:8080/ws/cockpit';
const DEFAULT_API_BASE =
  import.meta.env.VITE_API_BASE ?? 'http://localhost:8080';

function isValidSnapshot(data: unknown): data is TelemetrySnapshot {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Record<string, unknown>;
  return (
    typeof candidate.vehicle_id === 'string' &&
    typeof candidate.vcu === 'object' &&
    candidate.vcu !== null &&
    typeof candidate.bms === 'object' &&
    candidate.bms !== null &&
    typeof candidate.safety === 'object' &&
    candidate.safety !== null &&
    typeof candidate.ai === 'object' &&
    candidate.ai !== null
  );
}

export function useCockpitTelemetry(
  options: UseCockpitTelemetryOptions = {},
): UseCockpitTelemetryResult {
  const {
    wsUrl = DEFAULT_WS_URL,
    apiBaseUrl = DEFAULT_API_BASE,
    initialSnapshot,
    disableNetwork = false,
  } = options;

  const simulatorRef = useRef<LocalCockpitSimulator>(
    new LocalCockpitSimulator(initialSnapshot ?? createDefaultTelemetrySnapshot()),
  );
  const wsConnectedRef = useRef(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(
    () => initialSnapshot ?? simulatorRef.current.getSnapshot(),
  );
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    disableNetwork ? 'OFFLINE_SIM' : 'RECONNECTING',
  );

  // Sync when initialSnapshot changes (e.g., controlled tests)
  useEffect(() => {
    if (initialSnapshot) {
      simulatorRef.current = new LocalCockpitSimulator(initialSnapshot);
      setTelemetry(initialSnapshot);
    }
  }, [initialSnapshot]);

  // WebSocket live telemetry loop with exponential backoff + seamless local sim fallback
  useEffect(() => {
    if (disableNetwork) {
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let simInterval: number | null = null;
    let retryDelayMs = 1200;

    const startLocalSim = () => {
      if (simInterval !== null) return;
      simInterval = window.setInterval(() => {
        if (!wsConnectedRef.current && !disposed) {
          setTelemetry(simulatorRef.current.step(0.1));
        }
      }, 100);
    };

    const stopLocalSim = () => {
      if (simInterval !== null) {
        window.clearInterval(simInterval);
        simInterval = null;
      }
    };

    const connect = () => {
      if (disposed) return;

      try {
        socket = new WebSocket(wsUrl);
      } catch {
        wsConnectedRef.current = false;
        setConnectionStatus('OFFLINE_SIM');
        startLocalSim();
        reconnectTimer = window.setTimeout(connect, retryDelayMs);
        retryDelayMs = Math.min(8000, Math.round(retryDelayMs * 1.6));
        return;
      }

      socket.onopen = () => {
        if (disposed) return;
        wsConnectedRef.current = true;
        retryDelayMs = 1200;
        stopLocalSim();
        setConnectionStatus('LIVE_WS');
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const parsed: unknown = JSON.parse(String(event.data));
          if (isValidSnapshot(parsed)) {
            setTelemetry(parsed);
          }
        } catch {
          // Ignore malformed non-JSON heartbeat frames
        }
      };

      socket.onerror = () => {
        if (disposed) return;
        wsConnectedRef.current = false;
        setConnectionStatus('OFFLINE_SIM');
        startLocalSim();
      };

      socket.onclose = () => {
        if (disposed) return;
        wsConnectedRef.current = false;
        setConnectionStatus('OFFLINE_SIM');
        startLocalSim();
        reconnectTimer = window.setTimeout(connect, retryDelayMs);
        retryDelayMs = Math.min(8000, Math.round(retryDelayMs * 1.6));
      };
    };

    // Start local sim immediately if WS hasn't connected within 600ms
    const fallbackBootTimer = window.setTimeout(() => {
      if (!wsConnectedRef.current && !disposed) {
        setConnectionStatus('OFFLINE_SIM');
        startLocalSim();
      }
    }, 600);

    connect();

    return () => {
      disposed = true;
      wsConnectedRef.current = false;
      window.clearTimeout(fallbackBootTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      stopLocalSim();
      if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
        socket.close();
      }
    };
  }, [wsUrl, disableNetwork]);

  const sendSimControl = useCallback(
    async (patch: SimControlPayload) => {
      // Always update local simulator immediately for responsive UI when offline
      const nextLocal = simulatorRef.current.applyControl(patch);
      if (!wsConnectedRef.current || disableNetwork) {
        setTelemetry(nextLocal);
        return;
      }

      // Strip offline-only fields before sending to voltos_core POST /api/v1/sim/control
      const { simulate_ai_degraded: _ai, navigation_active: _nav, ...backendPayload } = patch;
      if (Object.keys(backendPayload).length === 0) {
        return;
      }

      try {
        const res = await fetch(`${apiBaseUrl}/api/v1/sim/control`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(backendPayload),
        });
        if (!res.ok) {
          setTelemetry(nextLocal);
        }
      } catch {
        // Backend unreachable -> apply seamlessly to local fallback
        setTelemetry(nextLocal);
      }
    },
    [apiBaseUrl, disableNetwork],
  );

  return {
    telemetry,
    connectionStatus,
    sendSimControl,
  };
}
