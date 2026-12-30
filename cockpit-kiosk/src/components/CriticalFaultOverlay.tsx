import React from 'react';
import type { TelemetrySnapshot } from '../types/telemetry';

export interface CriticalFaultOverlayProps {
  telemetry: TelemetrySnapshot;
}

const FAULT_DESCRIPTIONS: Record<string, string> = {
  BMS_OVERHEAT: 'Battery pack temperature exceeded 55.0 °C thermal limit (QCVN 31:2026/BXD).',
  BMS_CELL_IMBALANCE: 'Critical cell voltage delta >= 0.30 V detected across pack series.',
  BMS_OVERCURRENT: 'Battery discharge current exceeded 120 A protection ceiling.',
  BMS_UNDERVOLTAGE: 'Pack voltage dropped below 42.0 V safe cutoff threshold.',
  BMS_OVERVOLTAGE: 'Pack voltage exceeded 67.2 V maximum charge boundary.',
  THEFT_ALARM: 'Unauthorized IMU vibration/tilt detected while vehicle is locked.',
};

/**
 * Safety-critical non-dismissible overlay (QCVN 31:2026/BXD).
 * Renders above all normal cockpit UI whenever critical_faults is non-empty or theft_alarm is true.
 */
export const CriticalFaultOverlay: React.FC<CriticalFaultOverlayProps> = ({ telemetry }) => {
  const { safety, bms } = telemetry;
  const activeCodes = [...safety.critical_faults];

  if (safety.theft_alarm && !activeCodes.includes('THEFT_ALARM')) {
    activeCodes.push('THEFT_ALARM');
  }

  if (activeCodes.length === 0) {
    return null;
  }

  const isTheftOnly = activeCodes.length === 1 && activeCodes[0] === 'THEFT_ALARM';

  return (
    <div
      className="critical-overlay"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="critical-fault-heading"
      data-testid="critical-fault-overlay"
    >
      <div className="critical-overlay-card">
        <div className="critical-pulse-badge">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
            <line x1="12" y1="9" x2="12" y2="13" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <span>
            {isTheftOnly ? 'SECURITY ALERT • IMMOBILIZED' : 'CRITICAL SAFETY FAULT • QCVN 31:2026'}
          </span>
        </div>

        <h2 id="critical-fault-heading" className="critical-title">
          {isTheftOnly ? 'ANTI-THEFT ALARM TRIGGERED' : 'STOP VEHICLE IMMEDIATELY'}
        </h2>

        <div className="critical-fault-codes" data-testid="critical-fault-codes">
          {activeCodes.map((code) => (
            <span key={code} className="critical-code-chip">
              {code}
            </span>
          ))}
        </div>

        <p className="critical-directive">
          {activeCodes
            .map((code) => FAULT_DESCRIPTIONS[code] ?? `Critical system fault detected: ${code}.`)
            .join(' ')}
        </p>

        <div className="critical-metrics-row tabular-nums">
          <div className="critical-metric">
            <div className="critical-metric-label">Pack Temp</div>
            <div className="critical-metric-val">{bms.pack_temp_c.toFixed(1)} °C</div>
          </div>
          <div className="critical-metric">
            <div className="critical-metric-label">Voltage</div>
            <div className="critical-metric-val">{bms.pack_voltage_v.toFixed(1)} V</div>
          </div>
          <div className="critical-metric">
            <div className="critical-metric-label">Current</div>
            <div className="critical-metric-val">{bms.pack_current_a.toFixed(1)} A</div>
          </div>
          <div className="critical-metric">
            <div className="critical-metric-label">Cell Delta</div>
            <div className="critical-metric-val">{bms.cell_delta_mv} mV</div>
          </div>
        </div>

        <p className="critical-directive" style={{ fontSize: '0.78rem', opacity: 0.9 }}>
          {isTheftOnly
            ? 'Clear alarm using the authenticated VoltOS Companion App.'
            : 'Safety override cannot be dismissed while fault condition persists. Power derating active.'}
        </p>
      </div>
    </div>
  );
};
