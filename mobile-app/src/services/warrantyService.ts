/**
 * VoltOS e-Warranty & ODO Maintenance Milestone Service
 * Handles warranty expiry countdowns, ODO milestone scheduling (1,000 / 5,000 / 10,000 / 15,000 km),
 * and warranty/roadside rescue claim validation.
 */

import type {
  AuthSession,
  MaintenanceMilestone,
  WarrantyClaimCategory,
  WarrantyResponse,
} from '../types/voltos';

export const MAINTENANCE_MILESTONES_KM = [1000, 5000, 10000, 15000] as const;

export const VALID_WARRANTY_CLAIM_CATEGORIES: readonly WarrantyClaimCategory[] = [
  'BATTERY',
  'MOTOR',
  'ELECTRONICS',
  'ROADSIDE_RESCUE',
] as const;

export const MILESTONE_LABELS: Record<number, string> = {
  1000: 'First Break-In & Brake Inspection',
  5000: 'BMS Cell Balancing & Tire Alignment',
  10000: 'Full Drivetrain, Belt & Thermal Service',
  15000: 'Major Suspension, BMS SOH & Bearing Overhaul',
};

export type WarrantyHealthStatus = 'ACTIVE' | 'EXPIRING_SOON' | 'EXPIRED';

export type MilestoneStatus = 'COMPLETED' | 'DUE_SOON' | 'OVERDUE' | 'UPCOMING';

export interface ComputedMaintenanceMilestone {
  km: number;
  title: string;
  status: MilestoneStatus;
  completed: boolean;
  completed_at?: string;
  kmRemaining: number;
  progressPct: number;
}

export interface ClaimValidationResult {
  valid: boolean;
  error?: string;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DUE_SOON_WINDOW_KM = 300;
const EXPIRING_SOON_DAYS = 30;

/**
 * Normalizes a date to UTC midnight timestamp to guarantee deterministic day counts
 * independent of local device timezone or daylight savings.
 */
function toUtcMidnightMs(input: Date | string): number {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnlyMatch) {
      const year = Number(dateOnlyMatch[1]);
      const month = Number(dateOnlyMatch[2]) - 1;
      const day = Number(dateOnlyMatch[3]);
      return Date.UTC(year, month, day);
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      return Number.NaN;
    }
    return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  }
  return Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate());
}

/**
 * Calculates remaining warranty days until `expiryIsoDate`.
 * Clamps expired warranties cleanly to 0.
 */
export function calculateRemainingWarrantyDays(
  expiryIsoDate: string,
  referenceDate: Date = new Date()
): number {
  const expiryMs = toUtcMidnightMs(expiryIsoDate);
  const refMs = toUtcMidnightMs(referenceDate);
  if (Number.isNaN(expiryMs) || Number.isNaN(refMs)) {
    return 0;
  }
  const diffDays = Math.ceil((expiryMs - refMs) / MS_PER_DAY);
  return Math.max(0, diffDays);
}

/**
 * Classifies warranty expiry state for UI badge color-coding.
 */
export function getWarrantyStatus(
  expiryIsoDate: string,
  referenceDate: Date = new Date()
): WarrantyHealthStatus {
  const remaining = calculateRemainingWarrantyDays(expiryIsoDate, referenceDate);
  if (remaining <= 0) {
    return 'EXPIRED';
  }
  if (remaining <= EXPIRING_SOON_DAYS) {
    return 'EXPIRING_SOON';
  }
  return 'ACTIVE';
}

/**
 * Builds computed maintenance milestones for 1,000 / 5,000 / 10,000 / 15,000 km
 * combining backend completion records with current ODO reading.
 */
export function buildMaintenanceMilestones(
  currentOdoKm: number,
  existingMilestones: readonly MaintenanceMilestone[] = []
): ComputedMaintenanceMilestone[] {
  const safeOdo = Math.max(0, Number.isFinite(currentOdoKm) ? currentOdoKm : 0);
  const existingMap = new Map<number, MaintenanceMilestone>();

  for (const item of existingMilestones) {
    existingMap.set(item.km, item);
  }

  const allKmSet = new Set<number>([
    ...MAINTENANCE_MILESTONES_KM,
    ...existingMilestones.map((m) => m.km),
  ]);
  const sortedKm = Array.from(allKmSet).sort((a, b) => a - b);

  let previousThreshold = 0;

  return sortedKm.map((km) => {
    const existing = existingMap.get(km);
    const title = existing?.title ?? MILESTONE_LABELS[km] ?? `${km.toLocaleString()} km Service`;

    // If explicitly marked completed from service records, treat as COMPLETED.
    // Otherwise, if no backend milestone list was provided, infer historical completion for milestones strictly below ODO - 500km only when explicitly marked.
    const completed = Boolean(existing?.completed);
    const kmRemaining = Math.max(0, Number((km - safeOdo).toFixed(1)));

    let status: MilestoneStatus;
    if (completed) {
      status = 'COMPLETED';
    } else if (safeOdo >= km) {
      status = 'OVERDUE';
    } else if (km - safeOdo <= DUE_SOON_WINDOW_KM) {
      status = 'DUE_SOON';
    } else {
      status = 'UPCOMING';
    }

    const span = Math.max(1, km - previousThreshold);
    const rawProgress = completed
      ? 100
      : Math.max(0, Math.min(100, ((safeOdo - previousThreshold) / span) * 100));

    previousThreshold = km;

    return {
      km,
      title,
      status,
      completed,
      completed_at: existing?.completed_at,
      kmRemaining,
      progressPct: Math.round(rawProgress),
    };
  });
}

/**
 * Returns the next actionable (not yet completed) maintenance milestone.
 */
export function getNextMaintenanceMilestone(
  currentOdoKm: number,
  existingMilestones: readonly MaintenanceMilestone[] = []
): ComputedMaintenanceMilestone | null {
  const computed = buildMaintenanceMilestones(currentOdoKm, existingMilestones);
  const firstUncompleted = computed.find((m) => !m.completed);
  return firstUncompleted ?? null;
}

/**
 * Validates warranty or roadside rescue claim payloads prior to submission.
 */
export function validateWarrantyClaim(
  category: WarrantyClaimCategory,
  description: string
): ClaimValidationResult {
  if (!VALID_WARRANTY_CLAIM_CATEGORIES.includes(category)) {
    return {
      valid: false,
      error: 'Please select a valid claim category.',
    };
  }

  const trimmed = description.trim();
  if (trimmed.length < 10) {
    return {
      valid: false,
      error: 'Please provide at least 10 characters describing the issue or location.',
    };
  }

  if (trimmed.length > 500) {
    return {
      valid: false,
      error: 'Claim description must be 500 characters or fewer.',
    };
  }

  return { valid: true };
}

/**
 * Generates deterministic offline demo e-Warranty data aligned with the authenticated vehicle.
 */
export function buildOfflineWarrantyData(
  session: AuthSession,
  currentOdoKm = 1248.6
): WarrantyResponse {
  const suffix = session.vehicle_id.slice(-4);
  const isMoped = session.vehicle_class === 'ELECTRIC_MOPED';

  return {
    vehicle_id: session.vehicle_id,
    vin: session.vin,
    frame_no: `AVES-FR-2027-${suffix}`,
    motor_no: isMoped ? `AVES-MT4K-${suffix}` : `AVES-MT7K-${suffix}`,
    battery_serial: `LFP60V-VN27-${suffix}`,
    vehicle_warranty_until: '2029-06-30',
    battery_warranty_until: '2030-06-30',
    odo_km: currentOdoKm,
    maintenance_milestones: [
      {
        km: 1000,
        title: MILESTONE_LABELS[1000],
        completed: currentOdoKm >= 1000,
        completed_at: currentOdoKm >= 1000 ? '2026-10-18' : undefined,
      },
      {
        km: 5000,
        title: MILESTONE_LABELS[5000],
        completed: false,
      },
      {
        km: 10000,
        title: MILESTONE_LABELS[10000],
        completed: false,
      },
      {
        km: 15000,
        title: MILESTONE_LABELS[15000],
        completed: false,
      },
    ],
    service_history: [
      {
        date: '2026-10-18',
        odo_km: 1012,
        service_center: 'AVES Service Hub - 459C Bạch Mai, Hà Nội',
        summary: '1,000 km Break-In Check, Brake Pad Calibration & BMS Firmware v3.1.2',
        technician: 'Lê Hoàng Nam',
      },
    ],
    claims: [],
  };
}
