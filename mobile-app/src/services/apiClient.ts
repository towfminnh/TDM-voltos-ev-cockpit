/**
 * VoltOS Companion App — REST & WebSocket Client
 * Implements Vehicle-ID scoped Bearer authentication, vehicle commands, TBT streaming,
 * e-Warranty/claims, PDPL 2025 privacy toggles, and live /ws/mobile telemetry with offline demo fallback.
 */

import {
  DEMO_VEHICLES,
  type AuthErrorResponse,
  type AuthMeResponse,
  type AuthSession,
  type HealthResponse,
  type LogoutResponse,
  type MobileAlertEvent,
  type MobileSocketMessage,
  type NavigationTbtRequest,
  type NavigationTbtResponse,
  type PrivacySettings,
  type RideMode,
  type TelemetrySnapshot,
  type VehicleCommandResponse,
  type VehicleCommandType,
  type WarrantyClaim,
  type WarrantyClaimCategory,
  type WarrantyClaimResponse,
  type WarrantyResponse,
} from '../types/voltos';
import { buildOfflineWarrantyData } from './warrantyService';

const VEHICLE_ID_REGEX = /^AVES-[A-Z]{2}-\d{4}-\d{4}$/;
const PIN_REGEX = /^\d{4,8}$/;
const MAX_OFFLINE_FAILED_ATTEMPTS = 5;
const OFFLINE_LOCKOUT_SECONDS = 30;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly attemptsRemaining?: number;
  readonly retryAfterSec?: number;

  constructor(
    message: string,
    status: number,
    code: string,
    options?: { attemptsRemaining?: number; retryAfterSec?: number }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.attemptsRemaining = options?.attemptsRemaining;
    this.retryAfterSec = options?.retryAfterSec;
  }
}

export function validateVehicleId(vehicleId: string): { valid: boolean; error?: string } {
  const normalized = vehicleId.trim().toUpperCase();
  if (!normalized) {
    return { valid: false, error: 'Vehicle ID is required (e.g., AVES-VN-2027-0001).' };
  }
  if (!VEHICLE_ID_REGEX.test(normalized)) {
    return {
      valid: false,
      error: 'Invalid Vehicle ID format. Expected AVES-VN-YYYY-NNNN (e.g., AVES-VN-2027-0001).',
    };
  }
  return { valid: true };
}

export function validatePin(pin: string): { valid: boolean; error?: string } {
  const trimmed = pin.trim();
  if (!trimmed) {
    return { valid: false, error: 'Pairing PIN is required.' };
  }
  if (!PIN_REGEX.test(trimmed)) {
    return { valid: false, error: 'Pairing PIN must be 4 to 8 digits.' };
  }
  return { valid: true };
}

export function createDemoTelemetrySnapshot(
  session: AuthSession,
  overrides?: Partial<TelemetrySnapshot>
): TelemetrySnapshot {
  const isMoped = session.vehicle_class === 'ELECTRIC_MOPED';
  const base: TelemetrySnapshot = {
    timestamp_ms: Date.now(),
    vehicle_id: session.vehicle_id,
    vin: session.vin,
    model_name: session.model_name,
    vehicle_class: session.vehicle_class,
    state: 'PARKED',
    compliance: {
      profile_sha256_valid: true,
      legal_max_speed_kmh: isMoped ? 50 : 85,
      legal_max_power_w: isMoped ? 4000 : 7500,
      qcvn_speed_bias_applied: true,
      motion_locked: false,
    },
    vcu: {
      actual_speed_kmh: 0,
      display_speed_kmh: 0,
      power_w: 0,
      ride_mode: 'NORMAL',
      throttle_pct: 0,
      motor_temp_c: 34.5,
      odometer_km: 1248.6,
      trip_km: 14.3,
      ambient_lux_pct: 62,
      auto_night_mode: false,
      indicators: {
        left_turn: false,
        right_turn: false,
        high_beam: false,
        ready: true,
        kickstand_down: true,
        brake_active: false,
        charging: false,
      },
    },
    bms: {
      soc_pct: 82.4,
      soh_pct: 97.4,
      pack_voltage_v: 62.1,
      pack_current_a: 0.4,
      pack_temp_c: 33.8,
      cell_delta_mv: 22,
      cycle_count: 42,
    },
    safety: {
      critical_faults: [],
      warnings: [],
      theft_alarm: false,
      locked: false,
    },
    ai: {
      status: 'LIVE',
      fallback_active: false,
      dynamic_range_km: 74.2,
      linear_range_km: 82.4,
      wh_per_km: 27.6,
      anomaly_score: 0.04,
      bms_ai_status: 'NORMAL',
      inference_latency_ms: 1.7,
    },
    navigation: {
      active: false,
      provider: 'VN_FALLBACK',
      destination: '',
      maneuver: 'DEPART',
      distance_m: 0,
      street_name: '',
      eta_min: 0,
      remaining_km: 0,
      in_lez_zone: false,
      nearest_station: 'AVES Swap Station - 459C Bạch Mai (0.1 km)',
    },
    paired_app_connected: true,
  };

  return {
    ...base,
    ...overrides,
  };
}

interface OfflineLockoutEntry {
  failures: number;
  lockedUntilMs: number;
}

export interface ApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface LoginOptions {
  allowOfflineFallback?: boolean;
  forceOffline?: boolean;
}

export class VoltOsApiClient {
  private baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private session: AuthSession | null = null;

  // Offline demo state store (used strictly when backend is unreachable and offline demo mode is active)
  private readonly offlineLockouts = new Map<string, OfflineLockoutEntry>();
  private readonly offlinePrivacy = new Map<string, PrivacySettings>();
  private readonly offlineWarranty = new Map<string, WarrantyResponse>();
  private readonly offlineTelemetry = new Map<string, TelemetrySnapshot>();

  constructor(options: ApiClientOptions = {}) {
    const defaultUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8080';
    this.baseUrl = (options.baseUrl ?? defaultUrl).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  setBaseUrl(url: string): void {
    this.baseUrl = url.trim().replace(/\/+$/, '');
  }

  getSession(): AuthSession | null {
    return this.session;
  }

  setSession(session: AuthSession | null): void {
    this.session = session;
  }

  clearSession(): void {
    this.session = null;
  }

  isOfflineDemoMode(): boolean {
    return Boolean(this.session?.offline_mode);
  }

  getOfflineSnapshot(vehicleId?: string): TelemetrySnapshot | null {
    const targetId = vehicleId ?? this.session?.vehicle_id;
    if (!targetId) {
      return null;
    }
    return this.offlineTelemetry.get(targetId) ?? null;
  }

  private requireSession(): AuthSession {
    if (!this.session) {
      throw new ApiError('Authentication required. Please log in with your Vehicle ID.', 401, 'UNAUTHORIZED');
    }
    return this.session;
  }

  private async requestJson<T>(
    path: string,
    init: {
      method?: 'GET' | 'POST' | 'PUT';
      body?: unknown;
      requiresAuth?: boolean;
    } = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };

    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    if (init.requiresAuth) {
      const session = this.requireSession();
      headers.Authorization = `Bearer ${session.token}`;
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });

    const text = await response.text();
    let parsed: Record<string, unknown> = {};
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = { message: text };
      }
    }

    if (!response.ok) {
      const errBody = parsed as unknown as AuthErrorResponse;
      const code = errBody.error ?? `HTTP_${response.status}`;
      const message = this.formatApiErrorMessage(response.status, code, errBody);
      throw new ApiError(message, response.status, code, {
        attemptsRemaining: errBody.attempts_remaining,
        retryAfterSec: errBody.retry_after_sec,
      });
    }

    return parsed as unknown as T;
  }

  private formatApiErrorMessage(
    status: number,
    code: string,
    body: AuthErrorResponse
  ): string {
    if (status === 429 || code === 'ACCOUNT_LOCKED') {
      const wait = body.retry_after_sec ?? OFFLINE_LOCKOUT_SECONDS;
      return `Too many failed PIN attempts. Vehicle login locked for ${wait}s.`;
    }
    if (code === 'INVALID_CREDENTIALS') {
      if (typeof body.attempts_remaining === 'number') {
        return `Invalid Vehicle ID or PIN (${body.attempts_remaining} attempts remaining).`;
      }
      return 'Invalid Vehicle ID or PIN.';
    }
    if (code === 'VEHICLE_SCOPE_MISMATCH') {
      return 'Access denied: session token is strictly bound to another Vehicle ID.';
    }
    if (code === 'LEGAL_LIMIT_VIOLATION') {
      return 'Rejected: speed/power override exceeds Luật TTATGTĐB 2024 legal class ceiling.';
    }
    if (status === 409) {
      return body.message ?? 'Cannot lock vehicle while speed > 0 km/h.';
    }
    return body.message ?? `Request failed (${status}: ${code}).`;
  }

  async getHealth(): Promise<HealthResponse> {
    return this.requestJson<HealthResponse>('/api/v1/health', { method: 'GET' });
  }

  async login(
    vehicleIdInput: string,
    pinInput: string,
    options: LoginOptions = {}
  ): Promise<AuthSession> {
    const vehicleId = vehicleIdInput.trim().toUpperCase();
    const pin = pinInput.trim();

    const idCheck = validateVehicleId(vehicleId);
    if (!idCheck.valid) {
      throw new ApiError(idCheck.error ?? 'Invalid Vehicle ID', 400, 'INVALID_VEHICLE_ID');
    }

    const pinCheck = validatePin(pin);
    if (!pinCheck.valid) {
      throw new ApiError(pinCheck.error ?? 'Invalid PIN', 400, 'INVALID_PIN');
    }

    if (options.forceOffline) {
      return this.performOfflineLogin(vehicleId, pin);
    }

    try {
      const session = await this.requestJson<AuthSession>('/api/v1/auth/login', {
        method: 'POST',
        body: { vehicle_id: vehicleId, pin },
      });
      this.session = { ...session, offline_mode: false };
      return this.session;
    } catch (error) {
      // Only fall back to offline demo mode on genuine network failures, never on 401/403/429 server responses!
      if (error instanceof ApiError) {
        throw error;
      }
      if (options.allowOfflineFallback) {
        return this.performOfflineLogin(vehicleId, pin);
      }
      throw new ApiError(
        `Cannot reach VoltOS gateway at ${this.baseUrl}. Enable Offline Demo Mode to preview without a live backend.`,
        0,
        'NETWORK_UNREACHABLE'
      );
    }
  }

  private performOfflineLogin(vehicleId: string, pin: string): AuthSession {
    const now = Date.now();
    const lockout = this.offlineLockouts.get(vehicleId) ?? { failures: 0, lockedUntilMs: 0 };

    if (lockout.lockedUntilMs > now) {
      const retryAfterSec = Math.max(1, Math.ceil((lockout.lockedUntilMs - now) / 1000));
      throw new ApiError(
        `Too many failed PIN attempts. Vehicle login locked for ${retryAfterSec}s.`,
        429,
        'ACCOUNT_LOCKED',
        { retryAfterSec }
      );
    }

    const preset = DEMO_VEHICLES.find((v) => v.vehicle_id === vehicleId);
    if (!preset || preset.pin !== pin) {
      const nextFailures = lockout.failures + 1;
      if (nextFailures >= MAX_OFFLINE_FAILED_ATTEMPTS) {
        this.offlineLockouts.set(vehicleId, {
          failures: 0,
          lockedUntilMs: now + OFFLINE_LOCKOUT_SECONDS * 1000,
        });
        throw new ApiError(
          `Too many failed PIN attempts. Vehicle login locked for ${OFFLINE_LOCKOUT_SECONDS}s.`,
          429,
          'ACCOUNT_LOCKED',
          { retryAfterSec: OFFLINE_LOCKOUT_SECONDS }
        );
      }

      this.offlineLockouts.set(vehicleId, { failures: nextFailures, lockedUntilMs: 0 });
      const remaining = MAX_OFFLINE_FAILED_ATTEMPTS - nextFailures;
      throw new ApiError(
        `Invalid Vehicle ID or PIN (${remaining} attempts remaining).`,
        401,
        'INVALID_CREDENTIALS',
        { attemptsRemaining: remaining }
      );
    }

    this.offlineLockouts.delete(vehicleId);

    const session: AuthSession = {
      token: `demo-offline.${vehicleId}.${now}`,
      vehicle_id: preset.vehicle_id,
      vin: preset.vin,
      model_name: preset.model_name,
      vehicle_class: preset.vehicle_class,
      owner_name: preset.owner_name,
      expires_at: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      offline_mode: true,
    };

    this.session = session;
    this.ensureOfflineState(session);
    return session;
  }

  private ensureOfflineState(session: AuthSession): void {
    if (!this.offlineTelemetry.has(session.vehicle_id)) {
      this.offlineTelemetry.set(session.vehicle_id, createDemoTelemetrySnapshot(session));
    }
    if (!this.offlinePrivacy.has(session.vehicle_id)) {
      this.offlinePrivacy.set(session.vehicle_id, {
        gps_history_enabled: false,
        cloud_telemetry_enabled: false,
        diagnostic_sharing_enabled: false,
        offline_ai_only: true,
      });
    }
    if (!this.offlineWarranty.has(session.vehicle_id)) {
      const snap = this.offlineTelemetry.get(session.vehicle_id);
      this.offlineWarranty.set(
        session.vehicle_id,
        buildOfflineWarrantyData(session, snap?.vcu.odometer_km ?? 1248.6)
      );
    }
  }

  async logout(): Promise<LogoutResponse> {
    const current = this.session;
    this.session = null;

    if (!current || current.offline_mode) {
      return { status: 'LOGGED_OUT' };
    }

    try {
      const response = await this.fetchImpl(`${this.baseUrl}/api/v1/auth/logout`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${current.token}`,
        },
      });
      if (response.ok) {
        return (await response.json()) as LogoutResponse;
      }
    } catch {
      // Session already cleared locally on logout
    }
    return { status: 'LOGGED_OUT' };
  }

  async getMe(): Promise<AuthMeResponse> {
    const session = this.requireSession();
    if (session.offline_mode) {
      return {
        vehicle_id: session.vehicle_id,
        vin: session.vin,
        model_name: session.model_name,
        vehicle_class: session.vehicle_class,
        owner_name: session.owner_name,
        expires_at: session.expires_at,
      };
    }

    return this.requestJson<AuthMeResponse>('/api/v1/auth/me', {
      method: 'GET',
      requiresAuth: true,
    });
  }

  async sendVehicleCommand(
    command: VehicleCommandType,
    value?: string | number,
    targetVehicleId?: string
  ): Promise<VehicleCommandResponse> {
    const session = this.requireSession();
    const vehicleId = targetVehicleId ?? session.vehicle_id;

    if (session.offline_mode) {
      if (vehicleId !== session.vehicle_id) {
        throw new ApiError(
          'Access denied: session token is strictly bound to another Vehicle ID.',
          403,
          'VEHICLE_SCOPE_MISMATCH'
        );
      }

      this.ensureOfflineState(session);
      const snap = this.offlineTelemetry.get(session.vehicle_id)!;

      if (command === 'LOCK') {
        if (snap.vcu.actual_speed_kmh > 0) {
          throw new ApiError('Cannot lock vehicle while speed > 0 km/h.', 409, 'VEHICLE_MOVING');
        }
        snap.safety.locked = true;
        snap.state = 'LOCKED';
        return { status: 'APPLIED', locked: true };
      }

      if (command === 'UNLOCK') {
        snap.safety.locked = false;
        snap.safety.theft_alarm = false;
        snap.state = snap.safety.critical_faults.length > 0 ? 'CRITICAL_FAULT' : 'PARKED';
        return { status: 'APPLIED', locked: false, theft_alarm: false };
      }

      if (command === 'CLEAR_THEFT_ALARM') {
        snap.safety.theft_alarm = false;
        snap.state = snap.safety.locked ? 'LOCKED' : 'PARKED';
        return { status: 'APPLIED', theft_alarm: false };
      }

      if (command === 'SET_MODE' && (value === 'ECO' || value === 'NORMAL' || value === 'SPORT')) {
        snap.vcu.ride_mode = value as RideMode;
        return { status: 'APPLIED', ride_mode: value };
      }

      if (command === 'OVERRIDE_SPEED_LIMIT') {
        const requestedSpeed = Number(value ?? 0);
        if (requestedSpeed > snap.compliance.legal_max_speed_kmh) {
          throw new ApiError(
            'Rejected: speed/power override exceeds Luật TTATGTĐB 2024 legal class ceiling.',
            403,
            'LEGAL_LIMIT_VIOLATION'
          );
        }
        return { status: 'APPLIED' };
      }

      return { status: 'APPLIED' };
    }

    return this.requestJson<VehicleCommandResponse>('/api/v1/vehicle/command', {
      method: 'POST',
      requiresAuth: true,
      body: {
        vehicle_id: vehicleId,
        command,
        ...(value !== undefined ? { value } : {}),
      },
    });
  }

  async pushNavigationTbt(payload: NavigationTbtRequest): Promise<NavigationTbtResponse> {
    const session = this.requireSession();

    if (session.offline_mode) {
      if (payload.vehicle_id !== session.vehicle_id) {
        throw new ApiError(
          'Access denied: session token is strictly bound to another Vehicle ID.',
          403,
          'VEHICLE_SCOPE_MISMATCH'
        );
      }
      this.ensureOfflineState(session);
      const snap = this.offlineTelemetry.get(session.vehicle_id)!;
      snap.navigation = {
        active: payload.active,
        provider: payload.provider,
        destination: payload.destination,
        maneuver: payload.maneuver,
        distance_m: payload.distance_m,
        street_name: payload.street_name,
        eta_min: payload.eta_min,
        remaining_km: payload.remaining_km,
        in_lez_zone: payload.in_lez_zone,
        nearest_station: payload.nearest_station,
      };
      return { status: 'UPDATED', active: payload.active };
    }

    return this.requestJson<NavigationTbtResponse>('/api/v1/navigation/tbt', {
      method: 'POST',
      requiresAuth: true,
      body: payload,
    });
  }

  async getWarranty(): Promise<WarrantyResponse> {
    const session = this.requireSession();

    if (session.offline_mode) {
      this.ensureOfflineState(session);
      return this.offlineWarranty.get(session.vehicle_id)!;
    }

    return this.requestJson<WarrantyResponse>('/api/v1/warranty', {
      method: 'GET',
      requiresAuth: true,
    });
  }

  async submitWarrantyClaim(
    category: WarrantyClaimCategory,
    description: string,
    targetVehicleId?: string
  ): Promise<WarrantyClaimResponse> {
    const session = this.requireSession();
    const vehicleId = targetVehicleId ?? session.vehicle_id;

    if (session.offline_mode) {
      if (vehicleId !== session.vehicle_id) {
        throw new ApiError(
          'Access denied: session token is strictly bound to another Vehicle ID.',
          403,
          'VEHICLE_SCOPE_MISMATCH'
        );
      }
      this.ensureOfflineState(session);
      const createdAt = new Date().toISOString();
      const claimId = `CLM-${Date.now().toString().slice(-6)}`;
      const warranty = this.offlineWarranty.get(session.vehicle_id)!;
      const claimRecord: WarrantyClaim = {
        claim_id: claimId,
        vehicle_id: vehicleId,
        category,
        description: description.trim(),
        status: 'SUBMITTED',
        created_at: createdAt,
      };
      warranty.claims = [claimRecord, ...warranty.claims];
      return {
        claim_id: claimId,
        status: 'SUBMITTED',
        created_at: createdAt,
      };
    }

    return this.requestJson<WarrantyClaimResponse>('/api/v1/warranty/claim', {
      method: 'POST',
      requiresAuth: true,
      body: {
        vehicle_id: vehicleId,
        category,
        description: description.trim(),
      },
    });
  }

  async getPrivacy(): Promise<PrivacySettings> {
    const session = this.requireSession();

    if (session.offline_mode) {
      this.ensureOfflineState(session);
      return { ...this.offlinePrivacy.get(session.vehicle_id)! };
    }

    return this.requestJson<PrivacySettings>('/api/v1/privacy', {
      method: 'GET',
      requiresAuth: true,
    });
  }

  async updatePrivacy(
    settings: Pick<
      PrivacySettings,
      'gps_history_enabled' | 'cloud_telemetry_enabled' | 'diagnostic_sharing_enabled'
    >,
    targetVehicleId?: string
  ): Promise<PrivacySettings> {
    const session = this.requireSession();
    const vehicleId = targetVehicleId ?? session.vehicle_id;
    const normalized: PrivacySettings = {
      gps_history_enabled: Boolean(settings.gps_history_enabled),
      cloud_telemetry_enabled: Boolean(settings.cloud_telemetry_enabled),
      diagnostic_sharing_enabled: Boolean(settings.diagnostic_sharing_enabled),
      offline_ai_only: true,
    };

    if (session.offline_mode) {
      if (vehicleId !== session.vehicle_id) {
        throw new ApiError(
          'Access denied: session token is strictly bound to another Vehicle ID.',
          403,
          'VEHICLE_SCOPE_MISMATCH'
        );
      }
      this.ensureOfflineState(session);
      this.offlinePrivacy.set(session.vehicle_id, normalized);
      return { ...normalized };
    }

    return this.requestJson<PrivacySettings>('/api/v1/privacy', {
      method: 'PUT',
      requiresAuth: true,
      body: {
        vehicle_id: vehicleId,
        ...normalized,
      },
    });
  }
}

export type SocketConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'LIVE'
  | 'OFFLINE_DEMO'
  | 'AUTH_REJECTED';

export interface MobileSocketCallbacks {
  onSnapshot: (snapshot: TelemetrySnapshot) => void;
  onAlert: (alert: MobileAlertEvent) => void;
  onStatusChange: (status: SocketConnectionState) => void;
}

export interface WebSocketLike {
  readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  close(): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

/**
 * Builds the authenticated WebSocket URL `/ws/mobile?token=<bearer_token>` from an HTTP(S) base URL.
 */
export function buildMobileWebSocketUrl(baseUrl: string, token: string): string {
  const wsBase = baseUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/^https:\/\//i, 'wss://')
    .replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/ws/mobile?token=${encodeURIComponent(token)}`;
}

/**
 * Live WebSocket telemetry client for `/ws/mobile?token=...` with seamless offline demo fallback.
 */
export class MobileTelemetrySocket {
  private readonly apiClient: VoltOsApiClient;
  private readonly callbacks: MobileSocketCallbacks;
  private readonly wsFactory: WebSocketFactory;

  private ws: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private offlineInterval: ReturnType<typeof setInterval> | null = null;
  private closedByClient = false;

  constructor(
    apiClient: VoltOsApiClient,
    callbacks: MobileSocketCallbacks,
    wsFactory?: WebSocketFactory
  ) {
    this.apiClient = apiClient;
    this.callbacks = callbacks;
    this.wsFactory =
      wsFactory ??
      ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
  }

  connect(): void {
    this.closedByClient = false;
    const session = this.apiClient.getSession();
    if (!session) {
      this.callbacks.onStatusChange('AUTH_REJECTED');
      return;
    }

    if (session.offline_mode) {
      this.startOfflineStream(session);
      return;
    }

    this.callbacks.onStatusChange('CONNECTING');
    const url = buildMobileWebSocketUrl(this.apiClient.getBaseUrl(), session.token);

    try {
      const socket = this.wsFactory(url);
      this.ws = socket;

      socket.onopen = () => {
        this.callbacks.onStatusChange('LIVE');
      };

      socket.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as MobileSocketMessage;
          if ('type' in parsed && parsed.type === 'ALERT') {
            this.callbacks.onAlert(parsed);
          } else {
            this.callbacks.onSnapshot(parsed as TelemetrySnapshot);
          }
        } catch {
          // Ignore malformed non-JSON frames safely
        }
      };

      socket.onerror = () => {
        // Error is followed by onclose
      };

      socket.onclose = (event) => {
        this.ws = null;
        if (this.closedByClient) {
          this.callbacks.onStatusChange('DISCONNECTED');
          return;
        }
        if (event.code === 4401) {
          this.callbacks.onStatusChange('AUTH_REJECTED');
          return;
        }
        this.callbacks.onStatusChange('DISCONNECTED');
        this.scheduleReconnect();
      };
    } catch {
      this.startOfflineStream(session);
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByClient || this.reconnectTimer) {
      return;
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByClient) {
        this.connect();
      }
    }, 3000);
  }

  private startOfflineStream(session: AuthSession): void {
    this.stopTimers();
    this.callbacks.onStatusChange('OFFLINE_DEMO');

    const emitTick = () => {
      const current =
        this.apiClient.getOfflineSnapshot(session.vehicle_id) ??
        createDemoTelemetrySnapshot(session);
      current.timestamp_ms = Date.now();
      this.callbacks.onSnapshot({
        ...current,
        vcu: { ...current.vcu, indicators: { ...current.vcu.indicators } },
        bms: { ...current.bms },
        safety: {
          ...current.safety,
          critical_faults: [...current.safety.critical_faults],
          warnings: [...current.safety.warnings],
        },
        ai: { ...current.ai },
        navigation: { ...current.navigation },
      });
    };

    emitTick();
    this.offlineInterval = setInterval(emitTick, 1500);
  }

  private stopTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.offlineInterval) {
      clearInterval(this.offlineInterval);
      this.offlineInterval = null;
    }
  }

  disconnect(): void {
    this.closedByClient = true;
    this.stopTimers();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.callbacks.onStatusChange('DISCONNECTED');
  }
}
