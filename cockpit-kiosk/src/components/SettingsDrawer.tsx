import React from 'react';
import type {
  TelemetrySnapshot,
  ThemeMode,
  ThemePreference,
} from '../types/telemetry';

export interface SettingsDrawerProps {
  open: boolean;
  isMotionLocked: boolean;
  telemetry: TelemetrySnapshot;
  themePreference: ThemePreference;
  resolvedTheme: ThemeMode;
  onSelectTheme: (pref: ThemePreference) => void;
  onClose: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  isMotionLocked,
  telemetry,
  themePreference,
  resolvedTheme,
  onSelectTheme,
  onClose,
}) => {
  if (!open) {
    return null;
  }

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Cockpit Settings"
      data-testid="settings-drawer"
    >
      <div className="settings-drawer">
        <div className="drawer-header">
          <h2 className="drawer-title">Cockpit Settings</h2>
          <button
            id="btn-close-settings"
            type="button"
            className="header-btn"
            onClick={onClose}
          >
            Close
          </button>
        </div>

        {isMotionLocked && (
          <div className="motion-lock-banner" data-testid="drawer-motion-lock-notice" role="alert">
            <span>🔒</span>
            <span>
              Settings locked while moving (&gt; 5 km/h) per Nghị định 168/2024/NĐ-CP. Stop vehicle to modify configuration.
            </span>
          </div>
        )}

        {/* Display Brightness & Theme Mode */}
        <div>
          <div className="card-eyebrow" style={{ marginBottom: 8 }}>
            Display Mode (Ambient Sensor: {telemetry.vcu.ambient_lux_pct}% Lux)
          </div>
          <div className="segmented-control" role="radiogroup" aria-label="Display theme preference">
            {(['AUTO', 'NIGHT', 'DAY'] as const).map((pref) => (
              <button
                key={pref}
                type="button"
                disabled={isMotionLocked}
                className={`segmented-btn ${
                  themePreference === pref ? 'segmented-btn--active' : ''
                }`}
                onClick={() => onSelectTheme(pref)}
              >
                {pref}
              </button>
            ))}
          </div>
          <p style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 6 }}>
            Active profile: <strong>{resolvedTheme === 'night' ? 'OLED Night (#070B12)' : 'High-Contrast Daylight (#F4F7FA)'}</strong>.
            Auto switches to Night when Ambient Lux &lt; 35%.
          </p>
        </div>

        {/* Vietnam Regulatory Compliance & Identity */}
        <div>
          <div className="card-eyebrow" style={{ marginBottom: 8 }}>
            Vehicle Identity &amp; Compliance
          </div>
          <div className="settings-spec-list">
            <div className="spec-row">
              <span className="spec-row-label">Vehicle ID</span>
              <span className="spec-row-value">{telemetry.vehicle_id}</span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">VIN</span>
              <span className="spec-row-value">{telemetry.vin}</span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">Legal Class (Luật 2024)</span>
              <span className="spec-row-value">{telemetry.vehicle_class}</span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">Legal Speed / Power Ceiling</span>
              <span className="spec-row-value">
                {telemetry.compliance.legal_max_speed_kmh} km/h •{' '}
                {telemetry.compliance.legal_max_power_w} W
              </span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">SHA-256 Profile Integrity</span>
              <span className="spec-row-value">
                {telemetry.compliance.profile_sha256_valid ? 'VERIFIED' : 'TAMPER WARNING'}
              </span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">QCVN 14:2024 Speed Bias</span>
              <span className="spec-row-value">
                {telemetry.compliance.qcvn_speed_bias_applied ? 'ACTIVE (+3%)' : 'OFF'}
              </span>
            </div>
            <div className="spec-row">
              <span className="spec-row-label">PDPL 2025 Edge AI</span>
              <span className="spec-row-value">100% LOCAL OFFLINE</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
