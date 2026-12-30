import React from 'react';
import type { TelemetrySnapshot } from '../types/telemetry';

export interface AutomotiveClusterProps {
  telemetry: TelemetrySnapshot;
  isMotionLocked: boolean;
}

const MAX_DRIVE_POWER_W = 4000;
const MAX_REGEN_POWER_W = 1500;

const CX = 180;
const CY = 172;
const RADIUS = 136;

/**
 * Polar angle convention: 0 deg = 3 o'clock, angles increase clockwise in SVG.
 * Gauge spans 240 deg from 150 deg (lower-left) clockwise through 270 deg (top) to 390 deg (lower-right).
 * Zero power point sits at 212 deg:
 *   - 150 deg .. 212 deg (62 deg arc)  -> REGEN zone (-1500W .. 0W)
 *   - 212 deg .. 390 deg (178 deg arc) -> POWER zone (0W .. +4000W)
 */
const START_ANGLE = 150;
const ZERO_ANGLE = 212;
const END_ANGLE = 390;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const clampedStart = Math.min(startDeg, endDeg);
  const clampedEnd = Math.max(startDeg, endDeg);
  if (Math.abs(clampedEnd - clampedStart) < 0.2) {
    return '';
  }
  const start = polarToCartesian(cx, cy, r, clampedStart);
  const end = polarToCartesian(cx, cy, r, clampedEnd);
  const largeArcFlag = clampedEnd - clampedStart > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const AutomotiveCluster: React.FC<AutomotiveClusterProps> = ({
  telemetry,
  isMotionLocked,
}) => {
  const { vcu, compliance, state } = telemetry;
  const powerW = vcu.power_w;
  const isRegen = powerW < -10;

  const driveRatio = Math.max(0, Math.min(1, powerW / Math.max(1000, compliance.legal_max_power_w || MAX_DRIVE_POWER_W)));
  const regenRatio = Math.max(0, Math.min(1, Math.abs(Math.min(0, powerW)) / MAX_REGEN_POWER_W));

  const fullTrackPath = describeArc(CX, CY, RADIUS, START_ANGLE, END_ANGLE);
  const regenTrackPath = describeArc(CX, CY, RADIUS, START_ANGLE, ZERO_ANGLE);

  const activeDriveEnd = ZERO_ANGLE + driveRatio * (END_ANGLE - ZERO_ANGLE);
  const activeRegenStart = ZERO_ANGLE - regenRatio * (ZERO_ANGLE - START_ANGLE);

  const activeArcPath = isRegen
    ? describeArc(CX, CY, RADIUS, activeRegenStart, ZERO_ANGLE)
    : describeArc(CX, CY, RADIUS, ZERO_ANGLE, activeDriveEnd);

  const indicatorAngle = isRegen ? activeRegenStart : activeDriveEnd;
  const indicatorDot = polarToCartesian(CX, CY, RADIUS, indicatorAngle);

  // Tick marks along outer dial
  const ticks = Array.from({ length: 17 }, (_, idx) => {
    const angle = START_ANGLE + (idx / 16) * (END_ANGLE - START_ANGLE);
    const isMajor = idx % 4 === 0;
    const pOuter = polarToCartesian(CX, CY, RADIUS + 12, angle);
    const pInner = polarToCartesian(CX, CY, RADIUS + (isMajor ? 4 : 7), angle);
    return { idx, isMajor, pOuter, pInner };
  });

  const zeroMarkerOuter = polarToCartesian(CX, CY, RADIUS + 13, ZERO_ANGLE);
  const zeroMarkerInner = polarToCartesian(CX, CY, RADIUS - 11, ZERO_ANGLE);
  const regenLabelPos = polarToCartesian(CX, CY, RADIUS - 26, 174);
  const pwrLabelPos = polarToCartesian(CX, CY, RADIUS - 28, 362);

  const formattedPowerKw = `${powerW > 0 ? '+' : ''}${(powerW / 1000).toFixed(2)} kW`;

  return (
    <section
      className="cluster-center"
      aria-label="Primary Speedometer and Power Gauge"
      data-testid="automotive-cluster"
    >
      {/* Top Mode & State Row */}
      <div className="cluster-top-strip">
        <div className="drive-mode-pill" data-testid="drive-mode-badge">
          <span className="drive-mode-dot" aria-hidden="true" />
          <span>{vcu.ride_mode}</span>
        </div>

        <span className="card-eyebrow">
          {telemetry.model_name} • MAX {compliance.legal_max_speed_kmh} KM/H
        </span>

        <span
          className={`state-pill ${state === 'CRITICAL_FAULT' ? 'state-pill--fault' : ''}`}
          data-testid="vehicle-state-badge"
        >
          {state}
        </span>
      </div>

      {/* Curved SVG Power / Regen Arc Gauge + Tabular Digital Speedometer */}
      <div className="gauge-stage">
        <svg
          className="gauge-svg"
          viewBox="0 0 360 285"
          role="img"
          aria-label={`Power gauge reading ${formattedPowerKw}`}
        >
          <defs>
            <linearGradient id="drivePowerGrad" x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="var(--mode-accent)" />
              <stop offset="100%" stopColor="var(--mode-accent-secondary)" />
            </linearGradient>
            <filter id="arcGlow" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle Inner Concentric Ring */}
          <circle
            cx={CX}
            cy={CY}
            r={RADIUS - 22}
            fill="none"
            stroke="var(--gauge-inner-ring)"
            strokeWidth="1.5"
          />

          {/* Outer Scale Ticks */}
          {ticks.map((t) => (
            <line
              key={t.idx}
              x1={t.pInner.x}
              y1={t.pInner.y}
              x2={t.pOuter.x}
              y2={t.pOuter.y}
              stroke="var(--gauge-tick)"
              strokeWidth={t.isMajor ? 2.2 : 1.2}
              strokeLinecap="round"
            />
          ))}

          {/* Base Full Track */}
          <path
            d={fullTrackPath}
            fill="none"
            stroke="var(--gauge-track)"
            strokeWidth="15"
            strokeLinecap="round"
          />

          {/* Subtle Regen Zone Base Tint */}
          <path
            d={regenTrackPath}
            fill="none"
            stroke="var(--regen-green)"
            strokeOpacity="0.24"
            strokeWidth="15"
            strokeLinecap="round"
          />

          {/* Zero Power Calibration Tick */}
          <line
            x1={zeroMarkerInner.x}
            y1={zeroMarkerInner.y}
            x2={zeroMarkerOuter.x}
            y2={zeroMarkerOuter.y}
            stroke="var(--text-secondary)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />

          {/* Active Power or Regen Arc */}
          {activeArcPath && (
            <path
              className="gauge-arc-active"
              d={activeArcPath}
              fill="none"
              stroke={isRegen ? 'var(--regen-green)' : 'url(#drivePowerGrad)'}
              strokeWidth="15"
              strokeLinecap="round"
              filter="url(#arcGlow)"
              data-testid="power-regen-arc"
            />
          )}

          {/* Active Tip Marker */}
          <circle
            cx={indicatorDot.x}
            cy={indicatorDot.y}
            r="5.5"
            fill={isRegen ? 'var(--regen-green)' : 'var(--mode-accent-secondary)'}
            stroke="var(--bg-surface)"
            strokeWidth="2"
          />

          {/* Arc Zone Labels */}
          <text
            x={regenLabelPos.x}
            y={regenLabelPos.y}
            fill="var(--regen-green)"
            fontSize="10"
            fontWeight="800"
            letterSpacing="0.08em"
            textAnchor="middle"
          >
            CHG
          </text>
          <text
            x={pwrLabelPos.x}
            y={pwrLabelPos.y}
            fill="var(--text-muted)"
            fontSize="10"
            fontWeight="800"
            letterSpacing="0.08em"
            textAnchor="middle"
          >
            PWR
          </text>
        </svg>

        {/* Center Crisp Tabular Speedometer */}
        <div className="speed-readout-center">
          <h1 className="speed-digits tabular-nums" data-testid="speedometer-value">
            {vcu.display_speed_kmh}
          </h1>
          <span className="speed-unit">km/h</span>

          <div
            className={`power-readout-badge tabular-nums ${
              isRegen ? 'power-readout-badge--regen' : ''
            }`}
            data-testid="power-readout"
          >
            <span>{isRegen ? 'REGEN' : 'DRIVE'}</span>
            <span>{formattedPowerKw}</span>
          </div>
        </div>
      </div>

      {/* Motion Lock Notice (Nghị định 168/2024) */}
      {isMotionLocked && (
        <div className="motion-lock-banner" data-testid="motion-lock-banner" role="status">
          <span>🔒</span>
          <span>MOTION LOCK ACTIVE (&gt; 5 km/h) • Settings disabled per Nghị định 168/2024</span>
        </div>
      )}

      {/* ODO, Trip & Motor Temp Strip */}
      <div className="cluster-bottom-strip">
        <div className="odo-item">
          <span className="odo-label">ODO</span>
          <span className="odo-value tabular-nums" data-testid="odo-value">
            {vcu.odometer_km.toFixed(1)} km
          </span>
        </div>
        <div className="odo-item">
          <span className="odo-label">TRIP</span>
          <span className="odo-value tabular-nums" data-testid="trip-value">
            {vcu.trip_km.toFixed(1)} km
          </span>
        </div>
        <div className="odo-item">
          <span className="odo-label">MOTOR</span>
          <span className="odo-value tabular-nums">{vcu.motor_temp_c.toFixed(1)} °C</span>
        </div>
      </div>
    </section>
  );
};
