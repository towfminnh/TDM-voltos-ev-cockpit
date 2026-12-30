import React from 'react';
import type {
  ConnectionStatus,
  TelemetrySnapshot,
  ThemeMode,
  ThemePreference,
} from '../types/telemetry';
import {
  LockIcon,
  MoonIcon,
  SettingsGearIcon,
  SlidersIcon,
  SunIcon,
  TdmMark,
} from './Icons';

export interface TellTaleBarProps {
  telemetry: TelemetrySnapshot;
  connectionStatus: ConnectionStatus;
  resolvedTheme: ThemeMode;
  themePreference: ThemePreference;
  isMotionLocked: boolean;
  demoDeckOpen: boolean;
  onCycleTheme: () => void;
  onOpenSettings: () => void;
  onToggleDemoDeck: () => void;
}

export const TellTaleBar: React.FC<TellTaleBarProps> = ({
  telemetry,
  connectionStatus,
  resolvedTheme,
  themePreference,
  isMotionLocked,
  demoDeckOpen,
  onCycleTheme,
  onOpenSettings,
  onToggleDemoDeck,
}) => {
  const { indicators } = telemetry.vcu;
  const lowBattery = telemetry.bms.soc_pct < 15;
  const hasBmsFault = telemetry.safety.critical_faults.length > 0;
  const aiWarning =
    telemetry.ai.status === 'DEGRADED' ||
    telemetry.ai.fallback_active ||
    telemetry.ai.bms_ai_status !== 'NORMAL';

  const themeLabel =
    themePreference === 'AUTO'
      ? `AUTO ${resolvedTheme === 'night' ? 'N' : 'D'}`
      : themePreference;

  return (
    <header className="telltale-bar" aria-label="Vehicle Tell-Tale and Status Bar">
      {/* Left: TDM Brand Lockup, Vehicle ID & Pairing Status */}
      <div className="telltale-meta-left">
        <div className="brand-lockup" aria-label="TDM Digital Cockpit">
          <TdmMark height={13} />
          <span className="brand-wordmark">TDM</span>
          <span className="brand-os-sub">&bull; VoltOS</span>
        </div>

        <span className="status-chip tabular-nums" data-testid="vehicle-id-badge">
          {telemetry.vehicle_id}
        </span>

        <span
          className={`status-chip ${telemetry.paired_app_connected ? 'status-chip--paired' : ''}`}
          data-testid="app-paired-badge"
        >
          {telemetry.paired_app_connected ? 'App Paired' : 'App Offline'}
        </span>

        <span
          className={`status-chip ${
            connectionStatus === 'LIVE_WS' ? 'status-chip--ws' : 'status-chip--sim'
          }`}
          data-testid="connection-status-badge"
        >
          {connectionStatus === 'LIVE_WS' ? 'WS LIVE' : 'LOCAL SIM'}
        </span>
      </div>

      {/* Center: ISO 2575 Standardized Tell-Tales */}
      <div className="telltale-icons-center" role="group" aria-label="ISO 2575 Tell-Tale Indicators">
        {/* Left Turn Signal (ISO Green) */}
        <div
          className="telltale-lamp telltale-lamp--green telltale-lamp--blinker"
          data-active={indicators.left_turn ? 'true' : 'false'}
          data-testid="telltale-left-turn"
          title="Left Turn Signal"
          aria-label={`Left turn signal ${indicators.left_turn ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 4L3 12l9 8v-5h9V9h-9V4z" />
          </svg>
        </div>

        {/* High Beam (ISO Blue) */}
        <div
          className="telltale-lamp telltale-lamp--blue"
          data-active={indicators.high_beam ? 'true' : 'false'}
          data-testid="telltale-high-beam"
          title="High Beam (ISO 2575 Blue)"
          aria-label={`High beam ${indicators.high_beam ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" aria-hidden="true">
            <path d="M13 6c3.8 0 7 2.7 7 6s-3.2 6-7 6h-3V6h3z" />
            <line x1="3" y1="8" x2="7.5" y2="8" />
            <line x1="2.5" y1="12" x2="7.5" y2="12" />
            <line x1="3" y1="16" x2="7.5" y2="16" />
          </svg>
        </div>

        {/* READY Indicator (ISO Green) */}
        <div
          className="telltale-lamp telltale-lamp--green"
          data-active={indicators.ready && !hasBmsFault ? 'true' : 'false'}
          data-testid="telltale-ready"
          title="EV Drivetrain READY"
          aria-label={`Ready indicator ${indicators.ready && !hasBmsFault ? 'active' : 'off'}`}
        >
          <span className="ready-lamp-text">READY</span>
        </div>

        {/* Kickstand Down (ISO Red) */}
        <div
          className="telltale-lamp telltale-lamp--red"
          data-active={indicators.kickstand_down ? 'true' : 'false'}
          data-testid="telltale-kickstand"
          title="Side Stand / Kickstand Down"
          aria-label={`Kickstand warning ${indicators.kickstand_down ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
            <path d="M4 17h16" />
            <path d="M9 17l3-9h5" />
            <path d="M11 17l-2.5 3" />
          </svg>
        </div>

        {/* BMS Critical Fault (ISO Red) */}
        <div
          className="telltale-lamp telltale-lamp--red"
          data-active={hasBmsFault ? 'true' : 'false'}
          data-testid="telltale-bms-fault"
          title="BMS Critical Fault (QCVN 31:2026)"
          aria-label={`BMS fault indicator ${hasBmsFault ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
            <rect x="3" y="7" width="18" height="12" rx="1" />
            <line x1="7" y1="4" x2="7" y2="7" />
            <line x1="17" y1="4" x2="17" y2="7" />
            <path d="M12 10v3.5" />
            <line x1="12" y1="16" x2="12" y2="16.2" />
          </svg>
        </div>

        {/* Low Battery <15% (ISO Amber) */}
        <div
          className="telltale-lamp telltale-lamp--amber"
          data-active={lowBattery ? 'true' : 'false'}
          data-testid="telltale-low-battery"
          title="Low Battery (<15%)"
          aria-label={`Low battery warning ${lowBattery ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
            <rect x="2" y="7" width="17" height="10" rx="1" />
            <line x1="21.5" y1="10" x2="21.5" y2="14" />
            <rect x="5" y="10" width="3" height="4" fill="currentColor" />
          </svg>
        </div>

        {/* AI Warning / Fallback (ISO Amber) */}
        <div
          className="telltale-lamp telltale-lamp--amber"
          data-active={aiWarning ? 'true' : 'false'}
          data-testid="telltale-ai-warning"
          title="Edge AI Watchdog / Anomaly Warning"
          aria-label={`AI warning indicator ${aiWarning ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
            <path d="M12 3L2 20h20L12 3z" />
            <line x1="12" y1="9.5" x2="12" y2="14" />
            <line x1="12" y1="16.8" x2="12" y2="17" />
          </svg>
        </div>

        {/* Right Turn Signal (ISO Green) */}
        <div
          className="telltale-lamp telltale-lamp--green telltale-lamp--blinker"
          data-active={indicators.right_turn ? 'true' : 'false'}
          data-testid="telltale-right-turn"
          title="Right Turn Signal"
          aria-label={`Right turn signal ${indicators.right_turn ? 'active' : 'off'}`}
        >
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 4l9 8-9 8v-5H3V9h9V4z" />
          </svg>
        </div>
      </div>

      {/* Right: Utility Controls */}
      <div className="telltale-meta-right">
        <button
          id="btn-theme-toggle"
          type="button"
          className="header-btn"
          onClick={onCycleTheme}
          data-testid="theme-toggle-btn"
          title="Cycle Display Theme: Auto (Lux < 35%) / Night / Day"
        >
          {resolvedTheme === 'night' ? <MoonIcon size={13} /> : <SunIcon size={13} />}
          <span>{themeLabel}</span>
        </button>

        <button
          id="btn-settings-drawer"
          type="button"
          className={`header-btn ${isMotionLocked ? 'header-btn--locked' : ''}`}
          disabled={isMotionLocked}
          aria-disabled={isMotionLocked}
          onClick={onOpenSettings}
          data-testid="settings-btn"
          title={
            isMotionLocked
              ? 'Locked while moving (> 5 km/h) per Nghị định 168/2024'
              : 'Open Cockpit Settings'
          }
        >
          {isMotionLocked ? (
            <>
              <LockIcon size={13} />
              <span>Locked</span>
            </>
          ) : (
            <>
              <SettingsGearIcon size={13} />
              <span>Settings</span>
            </>
          )}
        </button>

        <button
          id="btn-demo-deck"
          type="button"
          className={`header-btn ${demoDeckOpen ? 'header-btn--active' : ''}`}
          onClick={onToggleDemoDeck}
          data-testid="demo-deck-toggle-btn"
        >
          <SlidersIcon size={13} />
          <span>{demoDeckOpen ? 'Hide Sim' : 'Demo Sim'}</span>
        </button>
      </div>
    </header>
  );
};
