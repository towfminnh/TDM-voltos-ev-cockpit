import React from 'react';
import type {
  ConnectionStatus,
  FaultInjectionType,
  RideMode,
  SimControlPayload,
  TelemetrySnapshot,
} from '../types/telemetry';
import { ChevronLeftIcon, ChevronRightIcon } from './Icons';

export interface DemoControlDeckProps {
  open: boolean;
  telemetry: TelemetrySnapshot;
  connectionStatus: ConnectionStatus;
  onControl: (patch: SimControlPayload) => Promise<void>;
}

const RIDE_MODES: RideMode[] = ['ECO', 'NORMAL', 'SPORT'];
const FAULT_OPTIONS: Array<{ label: string; value: FaultInjectionType }> = [
  { label: 'Clear Faults', value: 'NONE' },
  { label: 'Overheat 62°C', value: 'OVERHEAT' },
  { label: 'Cell Delta', value: 'CELL_IMBALANCE' },
  { label: 'Overcurrent', value: 'OVERCURRENT' },
  { label: 'Theft Alarm', value: 'THEFT_VIBRATION' },
];

export const DemoControlDeck: React.FC<DemoControlDeckProps> = ({
  open,
  telemetry,
  connectionStatus,
  onControl,
}) => {
  if (!open) {
    return null;
  }

  const { vcu, ai } = telemetry;
  const ind = vcu.indicators;

  return (
    <section
      className="demo-deck-wrapper"
      aria-label="Evaluator Demo Simulation Controls"
      data-testid="demo-control-deck"
    >
      <div className="demo-deck-panel">
        {/* Drive & Throttle */}
        <div className="demo-group">
          <div className="demo-group-label">
            <span>Throttle &amp; Regen</span>
            <span className="tabular-nums">{vcu.throttle_pct}%</span>
          </div>
          <input
            id="sim-throttle-slider"
            className="demo-slider"
            type="range"
            min={0}
            max={100}
            value={vcu.throttle_pct}
            aria-label="Throttle percentage"
            onChange={(e) => void onControl({ throttle_pct: Number(e.target.value) })}
          />
          <div className="demo-btn-row">
            <button
              type="button"
              className={`demo-btn ${ind.brake_active ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ brake_active: !ind.brake_active })}
            >
              {ind.brake_active ? 'Release Brake' : 'Brake / Regen'}
            </button>
            <button
              type="button"
              className="demo-btn"
              onClick={() => void onControl({ throttle_pct: 0, brake_active: true })}
            >
              Full Stop
            </button>
          </div>
        </div>

        {/* Ride Mode & Ambient Lux */}
        <div className="demo-group">
          <div className="demo-group-label">
            <span>Ride Mode &amp; Lux</span>
            <span className="tabular-nums">{vcu.ambient_lux_pct}% Lux</span>
          </div>
          <div className="demo-btn-row">
            {RIDE_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                className={`demo-btn ${vcu.ride_mode === mode ? 'demo-btn--active' : ''}`}
                onClick={() => void onControl({ ride_mode: mode })}
              >
                {mode}
              </button>
            ))}
          </div>
          <div className="demo-btn-row">
            <button
              type="button"
              className={`demo-btn ${vcu.ambient_lux_pct < 35 ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ ambient_lux_pct: 15 })}
            >
              Night (15%)
            </button>
            <button
              type="button"
              className={`demo-btn ${vcu.ambient_lux_pct >= 35 ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ ambient_lux_pct: 85 })}
            >
              Daylight (85%)
            </button>
          </div>
        </div>

        {/* ISO Tell-Tales & Kickstand */}
        <div className="demo-group">
          <div className="demo-group-label">
            <span>Indicators &amp; Stand</span>
            <span>{connectionStatus === 'LIVE_WS' ? 'POST /sim/control' : 'Offline Sim'}</span>
          </div>
          <div className="demo-btn-row">
            <button
              type="button"
              className={`demo-btn ${ind.left_turn ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ left_turn: !ind.left_turn })}
            >
              <ChevronLeftIcon size={12} />
              <span>Left</span>
            </button>
            <button
              type="button"
              className={`demo-btn ${ind.right_turn ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ right_turn: !ind.right_turn })}
            >
              <span>Right</span>
              <ChevronRightIcon size={12} />
            </button>
            <button
              type="button"
              className={`demo-btn ${ind.high_beam ? 'demo-btn--active' : ''}`}
              onClick={() => void onControl({ high_beam: !ind.high_beam })}
            >
              High Beam
            </button>
            <button
              type="button"
              className={`demo-btn ${ind.kickstand_down ? 'demo-btn--danger' : ''}`}
              onClick={() => void onControl({ kickstand_down: !ind.kickstand_down })}
            >
              Kickstand
            </button>
          </div>
        </div>

        {/* Fault Injection & Watchdog Sim */}
        <div className="demo-group">
          <div className="demo-group-label">
            <span>QCVN Fault Injection</span>
            <span>Watchdog</span>
          </div>
          <div className="demo-btn-row">
            {FAULT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`demo-btn ${opt.value !== 'NONE' ? 'demo-btn--danger' : ''}`}
                onClick={() => void onControl({ fault: opt.value })}
              >
                {opt.label}
              </button>
            ))}
            {connectionStatus !== 'LIVE_WS' && (
              <button
                type="button"
                className={`demo-btn ${ai.status === 'DEGRADED' ? 'demo-btn--active' : ''}`}
                onClick={() =>
                  void onControl({ simulate_ai_degraded: ai.status !== 'DEGRADED' })
                }
              >
                {ai.status === 'DEGRADED' ? 'Restore AI' : 'Kill AI Sim'}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
