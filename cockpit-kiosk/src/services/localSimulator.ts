import type {
  FaultInjectionType,
  RideMode,
  SimControlPayload,
  TelemetrySnapshot,
} from '../types/telemetry';

const LEGAL_MAX_SPEED_KMH = 50;
const LEGAL_MAX_POWER_W = 4000;
const NOMINAL_FULL_RANGE_KM = 100;

export function applyQcvnSpeedBias(actualKmh: number): number {
  if (actualKmh <= 0.05) {
    return 0;
  }
  const biased = Math.ceil(actualKmh * 1.03);
  return Math.min(LEGAL_MAX_SPEED_KMH, biased);
}

export function createDefaultTelemetrySnapshot(
  overrides?: Partial<TelemetrySnapshot>,
): TelemetrySnapshot {
  const base: TelemetrySnapshot = {
    timestamp_ms: Date.now(),
    vehicle_id: 'AVES-VN-2027-0001',
    vin: 'RLVAV2027HN000001',
    model_name: 'AVES Nova S1',
    vehicle_class: 'ELECTRIC_MOPED',
    state: 'PARKED',
    compliance: {
      profile_sha256_valid: true,
      legal_max_speed_kmh: LEGAL_MAX_SPEED_KMH,
      legal_max_power_w: LEGAL_MAX_POWER_W,
      qcvn_speed_bias_applied: true,
      motion_locked: false,
    },
    vcu: {
      actual_speed_kmh: 0,
      display_speed_kmh: 0,
      power_w: 0,
      ride_mode: 'NORMAL',
      throttle_pct: 0,
      motor_temp_c: 32.4,
      odometer_km: 1248.6,
      trip_km: 14.3,
      ambient_lux_pct: 22,
      auto_night_mode: true,
      indicators: {
        left_turn: false,
        right_turn: false,
        high_beam: false,
        ready: true,
        kickstand_down: false,
        brake_active: false,
        charging: false,
      },
    },
    bms: {
      soc_pct: 78.4,
      soh_pct: 97.2,
      pack_voltage_v: 61.8,
      pack_current_a: 0.4,
      pack_temp_c: 34.2,
      cell_delta_mv: 24,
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
      dynamic_range_km: 69.2,
      linear_range_km: 78.4,
      wh_per_km: 27.6,
      anomaly_score: 0.04,
      bms_ai_status: 'NORMAL',
      inference_latency_ms: 1.7,
    },
    navigation: {
      active: true,
      provider: 'GOOGLE_MAPS',
      destination: 'Hồ Hoàn Kiếm, Hà Nội',
      maneuver: 'TURN_RIGHT',
      distance_m: 180,
      street_name: 'Phố Huế',
      eta_min: 12,
      remaining_km: 4.2,
      in_lez_zone: true,
      nearest_station: 'AVES Swap Station - Tràng Tiền (0.4 km)',
    },
    paired_app_connected: true,
  };

  if (!overrides) {
    return base;
  }

  return {
    ...base,
    ...overrides,
    compliance: { ...base.compliance, ...overrides.compliance },
    vcu: {
      ...base.vcu,
      ...overrides.vcu,
      indicators: {
        ...base.vcu.indicators,
        ...overrides.vcu?.indicators,
      },
    },
    bms: { ...base.bms, ...overrides.bms },
    safety: { ...base.safety, ...overrides.safety },
    ai: { ...base.ai, ...overrides.ai },
    navigation: { ...base.navigation, ...overrides.navigation },
  };
}

const MODE_PARAMS: Record<
  RideMode,
  { maxSpeed: number; maxPower: number; whPerKmBase: number; rangeFactor: number }
> = {
  ECO: { maxSpeed: 34, maxPower: 2200, whPerKmBase: 22.8, rangeFactor: 1.04 },
  NORMAL: { maxSpeed: 44, maxPower: 3200, whPerKmBase: 28.4, rangeFactor: 0.91 },
  SPORT: { maxSpeed: 48.5, maxPower: 4000, whPerKmBase: 36.2, rangeFactor: 0.76 },
};

/**
 * Deterministic offline EV scooter simulator used seamlessly when the C++ WebSocket
 * backend (ws://localhost:8080/ws/cockpit) is unreachable.
 */
export class LocalCockpitSimulator {
  private snapshot: TelemetrySnapshot;
  private activeFault: FaultInjectionType = 'NONE';
  private simulateAiDegraded = false;

  constructor(initial?: TelemetrySnapshot) {
    this.snapshot = initial ? structuredClone(initial) : createDefaultTelemetrySnapshot();
  }

  getSnapshot(): TelemetrySnapshot {
    return structuredClone(this.snapshot);
  }

  applyControl(patch: SimControlPayload): TelemetrySnapshot {
    const vcu = this.snapshot.vcu;
    const ind = vcu.indicators;

    if (typeof patch.throttle_pct === 'number') {
      vcu.throttle_pct = Math.max(0, Math.min(100, Math.round(patch.throttle_pct)));
    }
    if (typeof patch.brake_active === 'boolean') {
      ind.brake_active = patch.brake_active;
    }
    if (patch.ride_mode) {
      vcu.ride_mode = patch.ride_mode;
    }
    if (typeof patch.left_turn === 'boolean') {
      ind.left_turn = patch.left_turn;
      if (patch.left_turn) ind.right_turn = false;
    }
    if (typeof patch.right_turn === 'boolean') {
      ind.right_turn = patch.right_turn;
      if (patch.right_turn) ind.left_turn = false;
    }
    if (typeof patch.high_beam === 'boolean') {
      ind.high_beam = patch.high_beam;
    }
    if (typeof patch.kickstand_down === 'boolean') {
      ind.kickstand_down = patch.kickstand_down;
      ind.ready = !patch.kickstand_down;
      if (patch.kickstand_down) {
        vcu.throttle_pct = 0;
      }
    }
    if (typeof patch.ambient_lux_pct === 'number') {
      vcu.ambient_lux_pct = Math.max(0, Math.min(100, Math.round(patch.ambient_lux_pct)));
      vcu.auto_night_mode = vcu.ambient_lux_pct < 35;
    }
    if (patch.fault) {
      this.activeFault = patch.fault;
      if (patch.fault === 'NONE') {
        this.snapshot.bms.pack_temp_c = 34.2;
        this.snapshot.bms.cell_delta_mv = 24;
        this.snapshot.safety.theft_alarm = false;
      }
    }
    if (typeof patch.simulate_ai_degraded === 'boolean') {
      this.simulateAiDegraded = patch.simulate_ai_degraded;
    }
    if (typeof patch.navigation_active === 'boolean') {
      this.snapshot.navigation.active = patch.navigation_active;
    }

    return this.step(0.1);
  }

  step(dtSec: number): TelemetrySnapshot {
    const s = this.snapshot;
    const vcu = s.vcu;
    const bms = s.bms;
    const ind = vcu.indicators;
    const modeCfg = MODE_PARAMS[vcu.ride_mode];

    const hasThrottle = !ind.kickstand_down && !ind.brake_active && this.activeFault === 'NONE';
    const targetSpeed = hasThrottle
      ? (vcu.throttle_pct / 100) * Math.min(modeCfg.maxSpeed, LEGAL_MAX_SPEED_KMH)
      : 0;

    let accelRate = 0;
    if (ind.brake_active) {
      accelRate = -24; // km/h per second braking
    } else if (targetSpeed > vcu.actual_speed_kmh) {
      accelRate = vcu.ride_mode === 'SPORT' ? 14 : vcu.ride_mode === 'NORMAL' ? 10 : 7;
    } else {
      accelRate = -5.5; // coasting drag
    }

    let nextSpeed = vcu.actual_speed_kmh + accelRate * dtSec;
    if (accelRate > 0 && nextSpeed > targetSpeed) nextSpeed = targetSpeed;
    if (accelRate < 0 && nextSpeed < targetSpeed) nextSpeed = targetSpeed;
    nextSpeed = Math.max(0, Math.min(LEGAL_MAX_SPEED_KMH, nextSpeed));

    vcu.actual_speed_kmh = Number(nextSpeed.toFixed(1));
    vcu.display_speed_kmh = applyQcvnSpeedBias(vcu.actual_speed_kmh);

    // Power & Regen
    if (ind.brake_active && vcu.actual_speed_kmh > 1.0) {
      const regenW = -Math.round(Math.min(1400, 320 + vcu.actual_speed_kmh * 22));
      vcu.power_w = regenW;
    } else if (hasThrottle && vcu.throttle_pct > 0) {
      const driveW = Math.round(
        Math.min(
          LEGAL_MAX_POWER_W,
          (vcu.throttle_pct / 100) * modeCfg.maxPower * (0.65 + 0.35 * (vcu.actual_speed_kmh / 50)),
        ),
      );
      vcu.power_w = driveW;
    } else {
      vcu.power_w = 0;
    }

    // Distance integration
    const distKm = (vcu.actual_speed_kmh * dtSec) / 3600;
    vcu.odometer_km = Number((vcu.odometer_km + distKm).toFixed(2));
    vcu.trip_km = Number((vcu.trip_km + distKm).toFixed(2));

    // BMS physics & fault injection
    const baseVoltage = 52.0 + (bms.soc_pct / 100) * 12.6;
    const rawCurrent = vcu.power_w / Math.max(48, baseVoltage);

    if (this.activeFault === 'OVERHEAT') {
      bms.pack_temp_c = 62.4;
      bms.cell_delta_mv = 45;
      bms.pack_current_a = Number(rawCurrent.toFixed(1));
    } else if (this.activeFault === 'CELL_IMBALANCE') {
      bms.pack_temp_c = 39.2;
      bms.cell_delta_mv = 345;
      bms.pack_current_a = Number(rawCurrent.toFixed(1));
    } else if (this.activeFault === 'OVERCURRENT') {
      bms.pack_temp_c = 44.8;
      bms.cell_delta_mv = 62;
      bms.pack_current_a = 132.5;
    } else {
      const targetTemp = 33.0 + Math.abs(vcu.power_w) / 450;
      bms.pack_temp_c = Number((bms.pack_temp_c + (targetTemp - bms.pack_temp_c) * dtSec * 0.6).toFixed(1));
      bms.cell_delta_mv = Math.round(22 + Math.abs(rawCurrent) * 0.35);
      bms.pack_current_a = Number(rawCurrent.toFixed(1));
    }

    // SOC update (1.8 kWh pack)
    const energyWh = (vcu.power_w * dtSec) / 3600;
    const socDelta = -(energyWh / 1800) * 100;
    bms.soc_pct = Number(Math.max(0, Math.min(100, bms.soc_pct + socDelta)).toFixed(1));
    bms.pack_voltage_v = Number(
      Math.max(44.0, Math.min(67.0, baseVoltage - bms.pack_current_a * 0.035)).toFixed(1),
    );
    vcu.motor_temp_c = Number((32 + Math.abs(vcu.power_w) / 220).toFixed(1));

    // QCVN 31:2026/BXD Critical Safety Evaluation
    const faults: string[] = [];
    const warnings: string[] = [];

    if (bms.pack_temp_c >= 55.0) faults.push('BMS_OVERHEAT');
    if (bms.cell_delta_mv >= 300) faults.push('BMS_CELL_IMBALANCE');
    if (bms.pack_current_a > 120.0) faults.push('BMS_OVERCURRENT');
    if (bms.pack_voltage_v < 42.0) faults.push('BMS_UNDERVOLTAGE');
    if (bms.pack_voltage_v > 67.2) faults.push('BMS_OVERVOLTAGE');

    if (bms.soc_pct < 15) warnings.push('LOW_BATTERY');
    if (ind.kickstand_down) warnings.push('KICKSTAND_DOWN');

    s.safety.critical_faults = faults;
    s.safety.warnings = warnings;
    s.safety.theft_alarm = this.activeFault === 'THEFT_VIBRATION';

    // Motion Lock (Nghị định 168/2024)
    s.compliance.motion_locked = vcu.display_speed_kmh > 5;

    // Vehicle State Machine
    if (faults.length > 0) {
      s.state = 'CRITICAL_FAULT';
    } else if (s.safety.theft_alarm) {
      s.state = 'THEFT_ALARM';
    } else if (s.safety.locked) {
      s.state = 'LOCKED';
    } else if (vcu.display_speed_kmh > 5) {
      s.state = 'DRIVING';
    } else {
      s.state = 'PARKED';
    }

    // Auto Night Mode (<35% lux)
    vcu.auto_night_mode = vcu.ambient_lux_pct < 35;

    // Edge AI vs Watchdog Fallback
    const linearRange = Number(((bms.soc_pct / 100) * NOMINAL_FULL_RANGE_KM).toFixed(1));
    const loadEfficiencyPenalty = 1 + (vcu.throttle_pct / 100) * 0.16;
    const whPerKm = Number((modeCfg.whPerKmBase * loadEfficiencyPenalty).toFixed(1));
    const dynamicRange = Number(
      Math.max(0, linearRange * modeCfg.rangeFactor * (bms.soh_pct / 100)).toFixed(1),
    );

    if (this.simulateAiDegraded) {
      s.ai = {
        status: 'DEGRADED',
        fallback_active: true,
        dynamic_range_km: Number((linearRange * modeCfg.rangeFactor).toFixed(1)),
        linear_range_km: linearRange,
        wh_per_km: modeCfg.whPerKmBase,
        anomaly_score: 0,
        bms_ai_status: 'WARNING',
        inference_latency_ms: 0,
      };
    } else {
      const anomalyScore =
        faults.length > 0 ? 0.94 : bms.pack_temp_c > 46 || bms.cell_delta_mv > 160 ? 0.48 : 0.04;
      s.ai = {
        status: 'LIVE',
        fallback_active: false,
        dynamic_range_km: dynamicRange,
        linear_range_km: linearRange,
        wh_per_km: whPerKm,
        anomaly_score: anomalyScore,
        bms_ai_status: anomalyScore >= 0.7 ? 'ANOMALY' : anomalyScore >= 0.35 ? 'WARNING' : 'NORMAL',
        inference_latency_ms: 1.8,
      };
    }

    s.timestamp_ms = Date.now();
    return this.getSnapshot();
  }
}
