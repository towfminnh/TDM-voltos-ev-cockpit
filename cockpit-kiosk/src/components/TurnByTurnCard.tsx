import React from 'react';
import type { NavigationState } from '../types/telemetry';
import { CompassIcon, ShieldCheckIcon, ZapIcon } from './Icons';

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
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
        <path d="M22 27V11H8" />
        <polyline points="13 6 8 11 13 16" />
      </svg>
    );
  }

  if (normalized.includes('RIGHT')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
        <path d="M10 27V11h14" />
        <polyline points="19 6 24 11 19 16" />
      </svg>
    );
  }

  if (normalized.includes('U_TURN')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
        <path d="M22 27V12a6 6 0 0 0-12 0v9" />
        <polyline points="6 17 10 21 14 17" />
      </svg>
    );
  }

  if (normalized.includes('ARRIVE')) {
    return (
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
        <path d="M16 4c-5 0-9 3.9-9 8.8C7 19.3 16 28 16 28s9-8.7 9-15.2C25 7.9 21 4 16 4z" />
        <circle cx="16" cy="13" r="3" />
      </svg>
    );
  }

  // Default: STRAIGHT
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <line x1="16" y1="27" x2="16" y2="7" />
      <polyline points="10 13 16 7 22 13" />
    </svg>
  );
}

export const TurnByTurnCard: React.FC<TurnByTurnCardProps> = ({ navigation }) => {
  const providerLabel =
    navigation.provider === 'GOOGLE_MAPS' ? 'Google Maps' : 'VN Route';

  return (
    <aside
      className="fascia-bay fascia-bay--right"
      aria-label="Turn-by-Turn Navigation and Hanoi LEZ Zone"
      data-testid="tbt-navigation-card"
    >
      <div className="bay-header">
        <span className="micro-label">Navigation</span>
        <span className="mono-tag">{providerLabel}</span>
      </div>

      {navigation.active ? (
        <>
          <div className="nav-maneuver-section">
            <div
              className="maneuver-icon-frame"
              data-testid="nav-maneuver-icon"
              aria-label={`Maneuver ${navigation.maneuver}`}
            >
              {renderManeuverIcon(navigation.maneuver)}
            </div>
            <div className="nav-distance-block">
              <div className="nav-distance tabular-nums" data-testid="nav-distance">
                {formatDistance(navigation.distance_m)}
              </div>
              <div className="nav-street" data-testid="nav-street-name" title={navigation.street_name}>
                {navigation.street_name}
              </div>
            </div>
          </div>

          <div className="nav-route-meta">
            <span className="micro-label">Destination</span>
            <span className="nav-dest-name" data-testid="nav-destination">
              {navigation.destination}
            </span>
            <div className="nav-eta-grid tabular-nums">
              <div className="nav-eta-cell">
                <span className="micro-label">ETA</span>
                <span className="nav-eta-val">{navigation.eta_min} min</span>
              </div>
              <div className="nav-eta-cell">
                <span className="micro-label">Remaining</span>
                <span className="nav-eta-val">{navigation.remaining_km.toFixed(1)} km</span>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="nav-standby" data-testid="nav-standby">
          <CompassIcon size={26} />
          <div className="nav-standby-title">No Active Route</div>
          <div className="nav-standby-sub">
            Start navigation in TDM Companion App to stream turn-by-turn guidance.
          </div>
        </div>
      )}

      {/* Restrained Hanoi LEZ Compliance Strip */}
      {navigation.in_lez_zone && (
        <div className="lez-strip" data-testid="hanoi-lez-badge" role="status">
          <ShieldCheckIcon size={19} />
          <div>
            <div className="lez-title">Hanoi LEZ Green Zone</div>
            <div className="lez-sub">Zero-Emission EV Access Permitted</div>
          </div>
        </div>
      )}

      {/* Nearest TDM Swap / Charging Station Row */}
      <div className="station-row" data-testid="nearest-station-card">
        <ZapIcon size={16} className="station-icon" />
        <div>
          <div className="micro-label">Nearest TDM Station</div>
          <div className="station-name">
            {navigation.nearest_station || 'TDM Swap Station - Tràng Tiền (0.4 km)'}
          </div>
        </div>
      </div>
    </aside>
  );
};
