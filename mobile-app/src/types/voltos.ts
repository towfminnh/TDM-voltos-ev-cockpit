/**
 * VoltOS Companion App — Canonical Protocol Type Definitions
 * Matches brain/04_FLOWS_AND_PROTOCOLS.md verbatim.
 */

export type VehicleClass = 'ELECTRIC_MOPED' | 'ELECTRIC_MOTORCYCLE';

export type VehicleOperationalState =
  | 'LOCKED'
  | 'THEFT_ALARM'
  | 'PARKED'
  | 'DRIVING'
  | 'CRITICAL_FAULT';

export type RideMode = 'ECO' | 'NORMAL' | 'SPORT';

export type AiStatus = 'LIVE' | 'DEGRADED';

export type BmsAiStatus = 'NORMAL' | 'WARNING' | 'ANOMALY';

export type NavigationProvider = 'GOOGLE_MAPS' | 'VN_FALLBACK';

export type TurnManeuver =
  | 'DEPART'
  | 'STRAIGHT'
  | 'TURN_LEFT'
  | 'TURN_RIGHT'
  | 'SLIGHT_LEFT'
  | 'SLIGHT_RIGHT'
  | 'UTURN'
  | 'ROUNDABOUT'
  | 'ARRIVE';

export type VehicleCommandType =
  | 'LOCK'
  | 'UNLOCK'
  | 'CLEAR_THEFT_ALARM'
  | 'SET_MODE'
  | 'OVERRIDE_SPEED_LIMIT';

export type WarrantyClaimCategory =
  | 'BATTERY'
  | 'MOTOR'
  | 'ELECTRONICS'
  | 'ROADSIDE_RESCUE';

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

export interface VcuTelemetry {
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

export interface BmsTelemetry {
  soc_pct: number;
  soh_pct: number;
  pack_voltage_v: number;
  pack_current_a: number;
  pack_temp_c: number;
  cell_delta_mv: number;
  cycle_count: number;
}

export interface SafetyTelemetry {
  critical_faults: string[];
  warnings: string[];
  theft_alarm: boolean;
  locked: boolean;
}

export interface AiTelemetry {
  status: AiStatus;
  fallback_active: boolean;
  dynamic_range_km: number;
  linear_range_km: number;
  wh_per_km: number;
  anomaly_score: number;
  bms_ai_status: BmsAiStatus;
  inference_latency_ms: number;
}

export interface NavigationTelemetry {
  active: boolean;
  provider: NavigationProvider;
  destination: string;
  maneuver: TurnManeuver;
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
  vehicle_class: VehicleClass;
  state: VehicleOperationalState;
  compliance: ComplianceState;
  vcu: VcuTelemetry;
  bms: BmsTelemetry;
  safety: SafetyTelemetry;
  ai: AiTelemetry;
  navigation: NavigationTelemetry;
  paired_app_connected: boolean;
}

export interface MobileAlertEvent {
  type: 'ALERT';
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  code: string;
  message?: string;
  timestamp_ms?: number;
}

export type MobileSocketMessage = TelemetrySnapshot | MobileAlertEvent;

export interface HealthResponse {
  status: 'OK' | string;
  vehicle_id: string;
  compliance_verified: boolean;
  ai_status: AiStatus;
  uptime_sec: number;
}

export interface LoginRequest {
  vehicle_id: string;
  pin: string;
}

export interface AuthSession {
  token: string;
  vehicle_id: string;
  vin: string;
  model_name: string;
  vehicle_class: VehicleClass;
  owner_name: string;
  expires_at: string;
  offline_mode?: boolean;
}

export interface AuthMeResponse {
  vehicle_id: string;
  vin: string;
  model_name: string;
  vehicle_class: VehicleClass;
  owner_name: string;
  expires_at?: string;
}

export interface AuthErrorResponse {
  error: string;
  message?: string;
  attempts_remaining?: number;
  retry_after_sec?: number;
}

export interface LogoutResponse {
  status: 'LOGGED_OUT';
}

export interface VehicleCommandRequest {
  vehicle_id: string;
  command: VehicleCommandType;
  value?: string | number;
}

export interface VehicleCommandResponse {
  status: 'APPLIED' | string;
  locked?: boolean;
  theft_alarm?: boolean;
  ride_mode?: RideMode;
  message?: string;
}

export interface NavigationTbtRequest {
  vehicle_id: string;
  active: boolean;
  destination: string;
  maneuver: TurnManeuver;
  distance_m: number;
  street_name: string;
  eta_min: number;
  remaining_km: number;
  in_lez_zone: boolean;
  nearest_station: string;
  provider: NavigationProvider;
}

export interface NavigationTbtResponse {
  status: 'UPDATED' | 'OK' | string;
  active?: boolean;
}

export interface MaintenanceMilestone {
  km: number;
  title: string;
  completed?: boolean;
  completed_at?: string;
}

export interface ServiceHistoryEntry {
  date: string;
  odo_km: number;
  service_center: string;
  summary: string;
  technician?: string;
}

export interface WarrantyClaim {
  claim_id: string;
  vehicle_id?: string;
  category: WarrantyClaimCategory;
  description: string;
  status: 'SUBMITTED' | 'IN_REVIEW' | 'RESOLVED' | string;
  created_at: string;
}

export interface WarrantyResponse {
  vehicle_id: string;
  vin: string;
  frame_no: string;
  motor_no: string;
  battery_serial: string;
  vehicle_warranty_until: string;
  battery_warranty_until: string;
  odo_km: number;
  maintenance_milestones: MaintenanceMilestone[];
  service_history: ServiceHistoryEntry[];
  claims: WarrantyClaim[];
}

export interface WarrantyClaimRequest {
  vehicle_id: string;
  category: WarrantyClaimCategory;
  description: string;
}

export interface WarrantyClaimResponse {
  claim_id: string;
  status: 'SUBMITTED' | string;
  created_at: string;
}

export interface PrivacySettings {
  gps_history_enabled: boolean;
  cloud_telemetry_enabled: boolean;
  diagnostic_sharing_enabled: boolean;
  offline_ai_only: true;
}

export interface DemoVehiclePreset {
  vehicle_id: string;
  pin: string;
  vin: string;
  model_name: string;
  vehicle_class: VehicleClass;
  owner_name: string;
  legal_max_speed_kmh: number;
  legal_max_power_w: number;
}

export const DEMO_VEHICLES: readonly DemoVehiclePreset[] = [
  {
    vehicle_id: 'AVES-VN-2027-0001',
    pin: '202701',
    vin: 'RLVAV2027HN000001',
    model_name: 'AVES Nova S1',
    vehicle_class: 'ELECTRIC_MOPED',
    owner_name: 'Nguyễn Minh Anh',
    legal_max_speed_kmh: 50,
    legal_max_power_w: 4000,
  },
  {
    vehicle_id: 'AVES-VN-2027-0002',
    pin: '202702',
    vin: 'RLVAV2027HN000002',
    model_name: 'AVES Nova Pro',
    vehicle_class: 'ELECTRIC_MOTORCYCLE',
    owner_name: 'Trần Quốc Bảo',
    legal_max_speed_kmh: 85,
    legal_max_power_w: 7500,
  },
] as const;

export type AppTab = 'vehicle' | 'navigation' | 'warranty' | 'profile';
