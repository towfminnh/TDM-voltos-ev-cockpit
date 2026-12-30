import React from 'react';
import type { NavigationState } from '../types/telemetry';

export interface TurnByTurnCardProps {
  navigation: NavigationState;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.max(0, Math.round(meters))} m`;
}

function renderManeuverIcon(maneuver: string): React.ReactNode {
  const normalized = maneuver.toUpperCase();

  if (normalized.includes('LEFT')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 27V13a4 4 0 0 0-4-4H7" />
        <path d="M12 4L7 9l5 5" />
      </svg>
    );
  }

  if (normalized.includes('RIGHT')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10 27V13a4 4 0 0 1 4-4h11" />
        <path d="M20 4l5 5-5 5" />
      </svg>
    );
  }

  if (normalized.includes('U_TURN')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 27V12a6 6 0 0 0-12 0v9" />
        <path d="M6 17l4 4 4-4" />
      </svg>
    );
  }

  if (normalized.includes('ARRIVE')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M16 4c-5 0-9 3.9-9 8.8C7 19.3 16 28 16 28s9-8.7 9-15.2C25 7.9 21 4 16 4z" />
        <circle cx="16" cy="13" r="3" />
      </svg>
    );
  }

  // Default: STRAIGHT
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="16" y1="27" x2="16" y2="6" />
      <path d="M10 12l6-6 6 6" />
    </svg>
  );
}

export const TurnByTurnCard: React.FC<TurnByTurnCardProps> = ({ navigation }) => {
  const providerLabel =
    navigation.provider === 'GOOGLE_MAPS' ? 'Google Maps' : 'VN Route Engine';

  return (
    <aside
      className="instrument-card"
      aria-label="Turn-by-Turn Navigation and Hanoi LEZ Zone"
      data-testid="tbt-navigation-card"
    >
      <div className="card-header-row">
        <span className="card-eyebrow">Turn-by-Turn Nav</span>
        <span className="pill-badge pill-badge--neutral">{providerLabel}</span>
      </div>

      {navigation.active ? (
        <>
          <div className="nav-maneuver-hero">
            <div
              className="maneuver-icon-box"
              data-testid="nav-maneuver-icon"
              aria-label={`Maneuver ${navigation.maneuver}`}
            >
              {renderManeuverIcon(navigation.maneuver)}
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="nav-distance tabular-nums" data-testid="nav-distance">
                {formatDistance(navigation.distance_m)}
              </div>
              <div className="nav-street" data-testid="nav-street-name" title={navigation.street_name}>
                {navigation.street_name}
              </div>
            </div>
          </div>

          <div className="nav-destination-block">
            <span className="metric-label">Destination</span>
            <span className="nav-dest-name" data-testid="nav-destination">
              {navigation.destination}
            </span>
            <div className="nav-eta-row tabular-nums">
              <span>ETA {navigation.eta_min} min</span>
              <span>{navigation.remaining_km.toFixed(1)} km left</span>
            </div>
          </div>
        </>
      ) : (
        <div className="nav-standby" data-testid="nav-standby">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <polygon points="3 11 22 2 13 21 11 13 3 11" />
          </svg>
          <strong style={{ fontSize: '0.86rem', color: 'var(--text-primary)' }}>
            No Active Route
          </strong>
          <span style={{ fontSize: '0.75rem' }}>
            Start navigation in VoltOS Companion App to stream Turn-by-Turn instructions.
          </span>
        </div>
      )}

      {/* Hanoi Low Emission Zone (LEZ) Green Zone Badge */}
      {navigation.in_lez_zone && (
        <div className="lez-badge-card" data-testid="hanoi-lez-badge" role="status">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="M9 12l2 2 4-4" />
          </svg>
          <div>
            <div className="lez-title">Hanoi LEZ Green Zone</div>
            <div className="lez-sub">Zero-Emission EV Access Permitted</div>
          </div>
        </div>
      )}

      {/* Nearest AVES Charging / Swap Station */}
      <div className="station-card" data-testid="nearest-station-card">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--mode-accent)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }}>
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
        </svg>
        <div>
          <div className="station-title">Nearest AVES Station</div>
          <div className="station-name">
            {navigation.nearest_station || 'AVES Swap Station - Tràng Tiền (0.4 km)'}
          </div>
        </div>
      </div>
    </aside>
  );
};
