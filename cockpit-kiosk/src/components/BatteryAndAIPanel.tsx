import React from 'react';
import type { TelemetrySnapshot } from '../types/telemetry';

export interface BatteryAndAIPanelProps {
  telemetry: TelemetrySnapshot;
}

const TOTAL_CELLS = 10;

export const BatteryAndAIPanel: React.FC<BatteryAndAIPanelProps> = ({ telemetry }) => {
  const { bms, ai } = telemetry;
  const socClamped = Math.max(0, Math.min(100, bms.soc_pct));
  const isLowBattery = socClamped < 15;
  const isAiDegraded = ai.status === 'DEGRADED' || ai.fallback_active;

  const packTempClass =
    bms.pack_temp_c >= 55
      ? 'metric-row-value--danger'
      : bms.pack_temp_c >= 45
        ? 'metric-row-value--warn'
        : '';

  const bmsHealthTagClass =
    ai.bms_ai_status === 'ANOMALY'
      ? 'mono-tag--danger'
      : ai.bms_ai_status === 'WARNING'
        ? 'mono-tag--degraded'
        : 'mono-tag--live';

  const maxRangeRef = Math.max(100, ai.dynamic_range_km, ai.linear_range_km);
  const aiBarPct = Math.min(100, (ai.dynamic_range_km / maxRangeRef) * 100);
  const linearBarPct = Math.min(100, (ai.linear_range_km / maxRangeRef) * 100);

  return (
    <aside
      className="fascia-bay fascia-bay--left"
      aria-label="Battery and Edge AI Telemetry"
    >
      <div className="bay-header">
        <span className="micro-label">Battery Pack</span>
        <span className="mono-tag tabular-nums">SOH {bms.soh_pct.toFixed(1)}%</span>
      </div>

      {/* SOC Readout + Flat Segmented 10-Cell Horizontal LFP Bar */}
      <div className="soc-section">
        <div className="soc-readout-row">
          <div className="tabular-nums" data-testid="soc-value">
            <span className="soc-value">{bms.soc_pct.toFixed(0)}</span>
            <span className="soc-unit">%</span>
          </div>
          <div className="soc-electrical tabular-nums">
            <div>{bms.pack_voltage_v.toFixed(1)} V</div>
            <div>{bms.pack_current_a.toFixed(1)} A</div>
          </div>
        </div>

        <div
          className="lfp-cell-bar"
          role="progressbar"
          aria-valuenow={Math.round(socClamped)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Battery State of Charge"
        >
          {Array.from({ length: TOTAL_CELLS }, (_, idx) => {
            const cellStart = idx * 10;
            const fillPct = Math.max(0, Math.min(100, (socClamped - cellStart) * 10));
            const cellStateClass = isLowBattery
              ? 'lfp-cell-fill--low'
              : socClamped < 25
                ? 'lfp-cell-fill--warn'
                : '';
            return (
              <div key={idx} className="lfp-cell" aria-hidden="true">
                {fillPct > 0 && (
                  <div
                    className={`lfp-cell-fill ${cellStateClass}`}
                    style={{ width: `${fillPct}%` }}
                  />
                )}
              </div>
            );
          })}
        </div>

        <div className="lfp-scale-row tabular-nums" aria-hidden="true">
          <span>E</span>
          <span>50</span>
          <span>F</span>
        </div>
      </div>

      {/* Hairline-Separated BMS Metrics List */}
      <div className="metrics-list">
        <div className="metric-row">
          <span className="metric-row-label">Pack Temp</span>
          <span className={`metric-row-value tabular-nums ${packTempClass}`}>
            {bms.pack_temp_c.toFixed(1)} &deg;C
          </span>
        </div>
        <div className="metric-row">
          <span className="metric-row-label">Cell Delta</span>
          <span
            className={`metric-row-value tabular-nums ${
              bms.cell_delta_mv >= 300 ? 'metric-row-value--danger' : ''
            }`}
          >
            {bms.cell_delta_mv} mV
          </span>
        </div>
        <div className="metric-row">
          <span className="metric-row-label">Efficiency</span>
          <span className="metric-row-value tabular-nums">{ai.wh_per_km.toFixed(1)} Wh/km</span>
        </div>
        <div className="metric-row">
          <span className="metric-row-label">Cycles</span>
          <span className="metric-row-value tabular-nums">{bms.cycle_count}</span>
        </div>
      </div>

      {/* Edge AI Dynamic Range vs Linear Range & Watchdog Health */}
      <div className="ai-section">
        <div className="ai-header-row">
          <span className="micro-label">Edge AI Range</span>
          <span
            className={`mono-tag ${isAiDegraded ? 'mono-tag--degraded' : 'mono-tag--live'}`}
            data-testid="ai-watchdog-badge"
          >
            {isAiDegraded ? 'AI DEGRADED - Fallback' : 'AI LIVE'}
          </span>
        </div>

        <div className="range-comparison">
          <div className="tabular-nums" data-testid="ai-dynamic-range">
            <span className="ai-range-value">{ai.dynamic_range_km.toFixed(1)}</span>
            <span className="ai-range-unit">km</span>
          </div>
          <div className="linear-range-block tabular-nums" data-testid="linear-range">
            <span className="linear-range-label">Linear est.</span>
            <span className="linear-range-val">{ai.linear_range_km.toFixed(1)} km</span>
          </div>
        </div>

        <div className="range-delta-bars" aria-hidden="true">
          <div className="range-bar-track">
            <div className="range-bar-fill-ai" style={{ width: `${aiBarPct}%` }} />
          </div>
          <div className="range-bar-track">
            <div className="range-bar-fill-linear" style={{ width: `${linearBarPct}%` }} />
          </div>
        </div>

        <div className="ai-footer-row">
          <span className={`mono-tag ${bmsHealthTagClass}`} data-testid="bms-ai-health-badge">
            BMS AI: {ai.bms_ai_status}
          </span>
          <span className="ai-latency-text tabular-nums">
            {isAiDegraded ? 'Watchdog Safe Mode' : `ONNX ${ai.inference_latency_ms.toFixed(1)} ms`}
          </span>
        </div>
      </div>
    </aside>
  );
};
