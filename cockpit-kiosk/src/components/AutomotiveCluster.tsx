import React from 'react';
import type { RideMode, TelemetrySnapshot } from '../types/telemetry';
import { LockIcon } from './Icons';

export interface AutomotiveClusterProps {
  telemetry: TelemetrySnapshot;
  isMotionLocked: boolean;
}

const RIDE_MODES: RideMode[] = ['ECO', 'NORMAL', 'SPORT'];
const MAX_DRIVE_POWER_W = 4000;
const MAX_REGEN_POWER_W = 1500;

const CX = 200;
const CY = 182;
const RADIUS = 150;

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

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
): string {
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

  const driveRatio = Math.max(
    0,
    Math.min(1, powerW / Math.max(1000, compliance.legal_max_power_w || MAX_DRIVE_POWER_W)),
  );
  const regenRatio = Math.max(0, Math.min(1, Math.abs(Math.min(0, powerW)) / MAX_REGEN_POWER_W));

  const fullTrackPath = describeArc(CX, CY, RADIUS, START_ANGLE, END_ANGLE);
  const regenTrackPath = describeArc(CX, CY, RADIUS, START_ANGLE, ZERO_ANGLE);

  const activeDriveEnd = ZERO_ANGLE + driveRatio * (END_ANGLE - ZERO_ANGLE);
  const activeRegenStart = ZERO_ANGLE - regenRatio * (ZERO_ANGLE - START_ANGLE);

  const activeArcPath = isRegen
    ? describeArc(CX, CY, RADIUS, activeRegenStart, ZERO_ANGLE)
    : describeArc(CX, CY, RADIUS, ZERO_ANGLE, activeDriveEnd);

  const indicatorAngle = isRegen ? activeRegenStart : activeDriveEnd;
  // Precision radial needle bar intersecting the arc ring
  const needleInner = polarToCartesian(CX, CY, RADIUS - 11, indicatorAngle);
  const needleOuter = polarToCartesian(CX, CY, RADIUS + 12, indicatorAngle);

  // 24 fine hairline ticks along outer calibration ring (major ticks every 4th)
  const ticks = Array.from({ length: 25 }, (_, idx) => {
    const angle = START_ANGLE + (idx / 24) * (END_ANGLE - START_ANGLE);
    const isMajor = idx % 4 === 0;
    const pOuter = polarToCartesian(CX, CY, RADIUS + 18, angle);
    const pInner = polarToCartesian(CX, CY, RADIUS + (isMajor ? 7 : 11), angle);
    return { idx, isMajor, pOuter, pInner };
  });

  const zeroMarkerOuter = polarToCartesian(CX, CY, RADIUS + 19, ZERO_ANGLE);
  const zeroMarkerInner = polarToCartesian(CX, CY, RADIUS - 13, ZERO_ANGLE);
  const regenLabelPos = polarToCartesian(CX, CY, RADIUS - 26, 178);
  const zeroLabelPos = polarToCartesian(CX, CY, RADIUS - 25, ZERO_ANGLE);
  const pwrLabelPos = polarToCartesian(CX, CY, RADIUS - 26, 362);

  const formattedPowerKw = `${powerW > 0 ? '+' : ''}${(powerW / 1000).toFixed(2)} kW`;

  return (
    <section
      className="cluster-center"
      aria-label="Primary Speedometer and Power Gauge"
      data-testid="automotive-cluster"
    >
      {/* Top Rail: Segmented Drive Mode Indicator, Model Spec & Vehicle State */}
      <div className="cluster-top-rail">
        <div className="mode-segmented" role="group" aria-label="Active Ride Mode">
          {RIDE_MODES.map((mode) => {
            const isActive = vcu.ride_mode === mode;
            return (
              <span
                key={mode}
                className={`mode-segment ${isActive ? 'mode-segment--active' : ''}`}
                data-testid={isActive ? 'drive-mode-badge' : undefined}
                aria-current={isActive ? 'true' : undefined}
              >
                {mode}
              </span>
            );
          })}
        </div>

        <span className="model-spec-label">
          {telemetry.model_name} &middot; MAX {compliance.legal_max_speed_kmh} KM/H
        </span>

        <span
          className={`state-tag ${state === 'CRITICAL_FAULT' ? 'state-tag--fault' : ''}`}
          data-testid="vehicle-state-badge"
        >
          {state}
        </span>
      </div>

      {/* Mechanical Flat Tick-Ring 240° Power/Regen Gauge + Tabular Speedometer */}
      <div className="gauge-stage">
        <svg
          className="gauge-svg"
          viewBox="0 0 400 300"
          role="img"
          aria-label={`Power gauge reading ${formattedPowerKw}`}
        >
          {/* Subtle Concentric Hairline Reference Ring */}
          <circle
            cx={CX}
            cy={CY}
            r={RADIUS - 18}
            fill="none"
            stroke="var(--gauge-inner-ring)"
            strokeWidth="1"
          />

          {/* 24 Fine Hairline Outer Calibration Ticks + Major Ticks */}
          {ticks.map((t) => (
            <line
              key={t.idx}
              x1={t.pInner.x.toFixed(2)}
              y1={t.pInner.y.toFixed(2)}
              x2={t.pOuter.x.toFixed(2)}
              y2={t.pOuter.y.toFixed(2)}
              stroke={t.isMajor ? 'var(--gauge-tick-major)' : 'var(--gauge-tick)'}
              strokeWidth={t.isMajor ? 1.8 : 1}
              strokeLinecap="butt"
            />
          ))}

          {/* Base Full Track — Crisp Flat Machined Arc */}
          <path
            d={fullTrackPath}
            fill="none"
            stroke="var(--gauge-track)"
            strokeWidth="10"
            strokeLinecap="butt"
          />

          {/* Regen Zone Subtle Base Tint */}
          <path
            d={regenTrackPath}
            fill="none"
            stroke="var(--regen-teal)"
            strokeOpacity="0.22"
            strokeWidth="10"
            strokeLinecap="butt"
          />

          {/* Active Power or Regen Arc — Flat Precision Stroke (Zero Glow) */}
          {activeArcPath && (
            <path
              className="gauge-arc-active"
              d={activeArcPath}
              fill="none"
              stroke={isRegen ? 'var(--regen-teal)' : 'var(--mode-accent)'}
              strokeWidth="10"
              strokeLinecap="butt"
              data-testid="power-regen-arc"
            />
          )}

          {/* Zero Power Calibration Rule */}
          <line
            x1={zeroMarkerInner.x.toFixed(2)}
            y1={zeroMarkerInner.y.toFixed(2)}
            x2={zeroMarkerOuter.x.toFixed(2)}
            y2={zeroMarkerOuter.y.toFixed(2)}
            stroke="var(--text-primary)"
            strokeWidth="1.8"
            strokeLinecap="butt"
          />

          {/* Precision Indicator Needle Bar */}
          <line
            x1={needleInner.x.toFixed(2)}
            y1={needleInner.y.toFixed(2)}
            x2={needleOuter.x.toFixed(2)}
            y2={needleOuter.y.toFixed(2)}
            stroke={isRegen ? 'var(--regen-teal)' : 'var(--mode-accent)'}
            strokeWidth="3"
            strokeLinecap="butt"
          />

          {/* Scale Typography Labels */}
          <text
            x={regenLabelPos.x}
            y={regenLabelPos.y}
            fill="var(--regen-teal)"
            fontFamily="var(--font-mono)"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.09em"
            textAnchor="middle"
          >
            CHG
          </text>
          <text
            x={zeroLabelPos.x}
            y={zeroLabelPos.y}
            fill="var(--text-secondary)"
            fontFamily="var(--font-mono)"
            fontSize="10"
            fontWeight="600"
            textAnchor="middle"
          >
            0
          </text>
          <text
            x={pwrLabelPos.x}
            y={pwrLabelPos.y}
            fill="var(--text-muted)"
            fontFamily="var(--font-mono)"
            fontSize="10"
            fontWeight="600"
            letterSpacing="0.09em"
            textAnchor="middle"
          >
            PWR
          </text>
        </svg>

        {/* Center Oversized Tabular Speedometer */}
        <div className="speed-readout-center">
          <h1 className="speed-digits tabular-nums" data-testid="speedometer-value">
            {vcu.display_speed_kmh}
          </h1>
          <span className="speed-unit">km/h</span>

          <div
            className={`power-readout-strip tabular-nums ${
              isRegen ? 'power-readout-strip--regen' : ''
            }`}
            data-testid="power-readout"
          >
            <span className="power-readout-mode">{isRegen ? 'REGEN' : 'DRIVE'}</span>
            <span>{formattedPowerKw}</span>
          </div>
        </div>
      </div>

      {/* Motion Lock Notice (Nghị định 168/2024) */}
      {isMotionLocked && (
        <div className="motion-lock-banner" data-testid="motion-lock-banner" role="status">
          <LockIcon size={13} />
          <span>MOTION LOCK ACTIVE (&gt; 5 km/h) &bull; Settings disabled per Nghị định 168/2024</span>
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
          <span className="odo-value tabular-nums">{vcu.motor_temp_c.toFixed(1)} &deg;C</span>
        </div>
      </div>
    </section>
  );
};
