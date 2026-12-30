import React from 'react';
import type { TelemetrySnapshot } from '../types/telemetry';

export interface BatteryAndAIPanelProps {
  telemetry: TelemetrySnapshot;
}

export const BatteryAndAIPanel: React.FC<BatteryAndAIPanelProps> = ({ telemetry }) => {
  const { bms, ai } = telemetry;
  const socClamped = Math.max(0, Math.min(100, bms.soc_pct));
  const isLowBattery = socClamped < 15;
  const isAiDegraded = ai.status === 'DEGRADED' || ai.fallback_active;

  const packTempClass =
    bms.pack_temp_c >= 55
      ? 'metric-value--danger'
      : bms.pack_temp_c >= 45
        ? 'metric-value--warn'
        : '';

  const bmsHealthBadgeClass =
    ai.bms_ai_status === 'ANOMALY'
      ? 'pill-badge--danger'
      : ai.bms_ai_status === 'WARNING'
        ? 'pill-badge--degraded'
        : 'pill-badge--live';

  return (
    <aside className="instrument-card" aria-label="Battery and Edge AI Telemetry">
      <div className="card-header-row">
        <span className="card-eyebrow">Battery Pack &amp; BMS</span>
        <span className="pill-badge pill-badge--neutral tabular-nums">
          SOH {bms.soh_pct.toFixed(1)}%
        </span>
      </div>

      {/* SOC Hero */}
      <div>
        <div className="soc-hero">
          <div className="tabular-nums" data-testid="soc-value">
            <span className="soc-value">{bms.soc_pct.toFixed(0)}</span>
            <span className="soc-unit">%</span>
          </div>
          <span className="metric-label tabular-nums">
            {bms.pack_voltage_v.toFixed(1)} V • {bms.pack_current_a.toFixed(1)} A
          </span>
        </div>

        <div
          className="soc-bar-track"
          role="progressbar"
          aria-valuenow={Math.round(socClamped)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Battery State of Charge"
          style={{ marginTop: 8 }}
        >
          <div
            className={`soc-bar-fill ${isLowBattery ? 'soc-bar-fill--low' : ''}`}
            style={{ width: `${socClamped}%` }}
          />
        </div>
      </div>

      {/* BMS Key Metrics Grid */}
      <div className="metrics-grid">
        <div className="metric-cell">
          <span className="metric-label">Pack Temp</span>
          <span className={`metric-value tabular-nums ${packTempClass}`}>
            {bms.pack_temp_c.toFixed(1)} °C
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Cell Delta</span>
          <span
            className={`metric-value tabular-nums ${
              bms.cell_delta_mv >= 300 ? 'metric-value--danger' : ''
            }`}
          >
            {bms.cell_delta_mv} mV
          </span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Efficiency</span>
          <span className="metric-value tabular-nums">{ai.wh_per_km.toFixed(1)} Wh/km</span>
        </div>
        <div className="metric-cell">
          <span className="metric-label">Cycles</span>
          <span className="metric-value tabular-nums">{bms.cycle_count}</span>
        </div>
      </div>

      {/* Edge AI Dynamic Range & Watchdog Health */}
      <div className="ai-range-box">
        <div className="card-header-row">
          <span className="card-eyebrow">Edge AI Smart Range</span>
          <span
            className={`pill-badge ${isAiDegraded ? 'pill-badge--degraded' : 'pill-badge--live'}`}
            data-testid="ai-watchdog-badge"
          >
            {isAiDegraded ? 'AI DEGRADED - Fallback' : 'AI LIVE'}
          </span>
        </div>

        <div className="range-compare-row">
          <div className="tabular-nums" data-testid="ai-dynamic-range">
            <span className="ai-range-primary">{ai.dynamic_range_km.toFixed(1)}</span>
            <span className="ai-range-unit">km</span>
          </div>
          <div className="linear-range-sub tabular-nums" data-testid="linear-range">
            Linear est.
            <br />
            <strong>{ai.linear_range_km.toFixed(1)} km</strong>
          </div>
        </div>

        <div className="ai-badge-row">
          <span className={`pill-badge ${bmsHealthBadgeClass}`} data-testid="bms-ai-health-badge">
            BMS AI: {ai.bms_ai_status}
          </span>
          <span className="metric-label tabular-nums">
            {isAiDegraded ? 'Watchdog Safe Mode' : `ONNX ${ai.inference_latency_ms.toFixed(1)} ms`}
          </span>
        </div>
      </div>
    </aside>
  );
};
