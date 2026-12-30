export type VehicleState =
  | 'LOCKED'
  | 'THEFT_ALARM'
  | 'PARKED'
  | 'DRIVING'
  | 'CRITICAL_FAULT';

export type RideMode = 'ECO' | 'NORMAL' | 'SPORT';

export type AiStatus = 'LIVE' | 'DEGRADED';

export type BmsAiStatus = 'NORMAL' | 'WARNING' | 'ANOMALY';

export type NavProvider = 'GOOGLE_MAPS' | 'VN_FALLBACK';

export type FaultInjectionType =
  | 'NONE'
  | 'OVERHEAT'
  | 'CELL_IMBALANCE'
  | 'OVERCURRENT'
  | 'THEFT_VIBRATION';

export type ThemeMode = 'night' | 'day';
export type ThemePreference = 'AUTO' | 'NIGHT' | 'DAY';
export type ConnectionStatus = 'LIVE_WS' | 'RECONNECTING' | 'OFFLINE_SIM';

export interface ComplianceState {
  profile_sha256_valid: boolean;
  legal_max_speed_kmh: number;
  legal_max_power_w: number;
  qcvn_speed_bias_applied: boolean;
  motion_locked: boolean;
}

export interface VcuIndicators {
  left_turn: boolean;
  right_turn: boolean;
  high_beam: boolean;
  ready: boolean;
  kickstand_down: boolean;
  brake_active: boolean;
  charging: boolean;
}

export interface VcuState {
  actual_speed_kmh: number;
  display_speed_kmh: number;
  power_w: number;
  ride_mode: RideMode;
  throttle_pct: number;
  motor_temp_c: number;
  odometer_km: number;
  trip_km: number;
  ambient_lux_pct: number;
  auto_night_mode: boolean;
  indicators: VcuIndicators;
}

export interface BmsState {
  soc_pct: number;
  soh_pct: number;
  pack_voltage_v: number;
  pack_current_a: number;
  pack_temp_c: number;
  cell_delta_mv: number;
  cycle_count: number;
}

export interface SafetyState {
  critical_faults: string[];
  warnings: string[];
  theft_alarm: boolean;
  locked: boolean;
}

export interface AiState {
  status: AiStatus;
  fallback_active: boolean;
  dynamic_range_km: number;
  linear_range_km: number;
  wh_per_km: number;
  anomaly_score: number;
  bms_ai_status: BmsAiStatus;
  inference_latency_ms: number;
}

export interface NavigationState {
  active: boolean;
  provider: NavProvider;
  destination: string;
  maneuver: string;
  distance_m: number;
  street_name: string;
  eta_min: number;
  remaining_km: number;
  in_lez_zone: boolean;
  nearest_station: string;
}

export interface TelemetrySnapshot {
  timestamp_ms: number;
  vehicle_id: string;
  vin: string;
  model_name: string;
  vehicle_class: string;
  state: VehicleState;
  compliance: ComplianceState;
  vcu: VcuState;
  bms: BmsState;
  safety: SafetyState;
  ai: AiState;
  navigation: NavigationState;
  paired_app_connected: boolean;
}

export interface SimControlPayload {
  throttle_pct?: number;
  brake_active?: boolean;
  ride_mode?: RideMode;
  left_turn?: boolean;
  right_turn?: boolean;
  high_beam?: boolean;
  kickstand_down?: boolean;
  ambient_lux_pct?: number;
  fault?: FaultInjectionType;
  /** Offline-only demo helper to test Watchdog AI fallback without backend */
  simulate_ai_degraded?: boolean;
  /** Offline-only demo helper to toggle navigation preview */
  navigation_active?: boolean;
}
