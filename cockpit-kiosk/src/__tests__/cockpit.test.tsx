import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import {
  applyQcvnSpeedBias,
  createDefaultTelemetrySnapshot,
  LocalCockpitSimulator,
} from '../services/localSimulator';

describe('VoltOS Smart Cockpit Web Kiosk (TC-KIOSK-01..07)', () => {
  it('TC-KIOSK-01: renders primary automotive cluster telemetry, Vehicle-ID, and paired badge', () => {
    const snapshot = createDefaultTelemetrySnapshot({
      vcu: {
        ...createDefaultTelemetrySnapshot().vcu,
        actual_speed_kmh: 34.0,
        display_speed_kmh: 36,
        power_w: 1850,
        odometer_km: 1248.6,
        trip_km: 14.3,
      },
    });

    render(<App initialSnapshot={snapshot} disableNetwork />);

    expect(screen.getByTestId('vehicle-id-badge')).toHaveTextContent('AVES-VN-2027-0001');
    expect(screen.getByTestId('app-paired-badge')).toHaveTextContent('App Paired');
    expect(screen.getByTestId('speedometer-value')).toHaveTextContent('36');
    expect(screen.getByTestId('power-readout')).toHaveTextContent('DRIVE');
    expect(screen.getByTestId('power-readout')).toHaveTextContent('+1.85 kW');
    expect(screen.getByTestId('odo-value')).toHaveTextContent('1248.6 km');
    expect(screen.getByTestId('trip-value')).toHaveTextContent('14.3 km');
    expect(screen.getByTestId('soc-value')).toHaveTextContent('78%');
  });

  it('TC-KIOSK-02: switches automatically between OLED Night Mode (lux < 35) and High-Contrast Daylight Mode (lux >= 35) with manual override', async () => {
    const user = userEvent.setup();
    const nightSnapshot = createDefaultTelemetrySnapshot({
      vcu: {
        ...createDefaultTelemetrySnapshot().vcu,
        ambient_lux_pct: 18,
        auto_night_mode: true,
      },
    });

    const { rerender } = render(<App initialSnapshot={nightSnapshot} disableNetwork />);
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-theme', 'night');

    const daySnapshot = createDefaultTelemetrySnapshot({
      vcu: {
        ...createDefaultTelemetrySnapshot().vcu,
        ambient_lux_pct: 82,
        auto_night_mode: false,
      },
    });
    rerender(<App initialSnapshot={daySnapshot} disableNetwork />);
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-theme', 'day');

    // Manual override from AUTO -> NIGHT -> DAY -> AUTO
    const themeBtn = screen.getByTestId('theme-toggle-btn');
    await user.click(themeBtn);
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-theme', 'night');

    await user.click(themeBtn);
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-theme', 'day');
  });

  it('TC-KIOSK-03: updates drive mode badge and dynamic accent theme attribute across ECO, NORMAL, and SPORT', () => {
    const modes = ['ECO', 'NORMAL', 'SPORT'] as const;
    const base = createDefaultTelemetrySnapshot();
    const { rerender } = render(<App initialSnapshot={base} disableNetwork />);

    for (const mode of modes) {
      const snap = createDefaultTelemetrySnapshot({
        vcu: { ...base.vcu, ride_mode: mode },
      });
      rerender(<App initialSnapshot={snap} disableNetwork />);

      expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-drive-mode', mode);
      expect(screen.getByTestId('drive-mode-badge')).toHaveTextContent(mode);
    }
  });

  it('TC-KIOSK-04: enforces Motion Lock (> 5 km/h per Nghị định 168/2024) locking settings while riding and unlocking when stopped', async () => {
    const user = userEvent.setup();
    const base = createDefaultTelemetrySnapshot();

    const movingSnapshot = createDefaultTelemetrySnapshot({
      state: 'DRIVING',
      compliance: { ...base.compliance, motion_locked: true },
      vcu: { ...base.vcu, actual_speed_kmh: 28, display_speed_kmh: 29 },
    });

    const { rerender } = render(<App initialSnapshot={movingSnapshot} disableNetwork />);

    const settingsBtn = screen.getByTestId('settings-btn');
    expect(settingsBtn).toBeDisabled();
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-motion-locked', 'true');
    expect(screen.getByTestId('motion-lock-banner')).toHaveTextContent('Nghị định 168/2024');
    expect(screen.queryByTestId('settings-drawer')).not.toBeInTheDocument();

    // Stop vehicle (speed <= 5 km/h) -> settings unlocked
    const stoppedSnapshot = createDefaultTelemetrySnapshot({
      state: 'PARKED',
      compliance: { ...base.compliance, motion_locked: false },
      vcu: { ...base.vcu, actual_speed_kmh: 0, display_speed_kmh: 0 },
    });
    rerender(<App initialSnapshot={stoppedSnapshot} disableNetwork />);

    expect(screen.getByTestId('settings-btn')).not.toBeDisabled();
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-motion-locked', 'false');

    await user.click(screen.getByTestId('settings-btn'));
    expect(screen.getByTestId('settings-drawer')).toBeInTheDocument();
  });

  it('TC-KIOSK-05: renders non-dismissible RED Critical Fault Overlay on BMS faults and theft alarm above normal UI', () => {
    const base = createDefaultTelemetrySnapshot();
    const overheatSnapshot = createDefaultTelemetrySnapshot({
      state: 'CRITICAL_FAULT',
      bms: { ...base.bms, pack_temp_c: 62.5 },
      safety: {
        critical_faults: ['BMS_OVERHEAT'],
        warnings: [],
        theft_alarm: false,
        locked: false,
      },
    });

    const { rerender } = render(<App initialSnapshot={overheatSnapshot} disableNetwork />);

    const overlay = screen.getByTestId('critical-fault-overlay');
    expect(overlay).toBeInTheDocument();
    expect(overlay).toHaveAttribute('role', 'alertdialog');
    expect(screen.getByTestId('critical-fault-codes')).toHaveTextContent('BMS_OVERHEAT');
    expect(overlay).toHaveTextContent('QCVN 31:2026');
    // Must be non-dismissible (no close/dismiss button inside overlay)
    expect(overlay.querySelector('button')).toBeNull();

    // Also verifies theft alarm overlay
    const theftSnapshot = createDefaultTelemetrySnapshot({
      state: 'THEFT_ALARM',
      safety: {
        critical_faults: [],
        warnings: [],
        theft_alarm: true,
        locked: true,
      },
    });
    rerender(<App initialSnapshot={theftSnapshot} disableNetwork />);
    expect(screen.getByTestId('critical-fault-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('critical-fault-codes')).toHaveTextContent('THEFT_ALARM');
  });

  it('TC-KIOSK-06: displays Turn-by-Turn navigation card with maneuver SVG, distance, street name, Hanoi LEZ Green Zone badge, and nearest AVES station', () => {
    const base = createDefaultTelemetrySnapshot();
    const navSnapshot = createDefaultTelemetrySnapshot({
      navigation: {
        active: true,
        provider: 'GOOGLE_MAPS',
        destination: 'Hồ Hoàn Kiếm, Hà Nội',
        maneuver: 'TURN_RIGHT',
        distance_m: 180,
        street_name: 'Phố Huế',
        eta_min: 12,
        remaining_km: 4.2,
        in_lez_zone: true,
        nearest_station: 'AVES Swap Station - Tràng Tiền (0.4 km)',
      },
    });

    const { rerender } = render(<App initialSnapshot={navSnapshot} disableNetwork />);

    expect(screen.getByTestId('nav-maneuver-icon')).toBeInTheDocument();
    expect(screen.getByTestId('nav-distance')).toHaveTextContent('180 m');
    expect(screen.getByTestId('nav-street-name')).toHaveTextContent('Phố Huế');
    expect(screen.getByTestId('nav-destination')).toHaveTextContent('Hồ Hoàn Kiếm, Hà Nội');
    expect(screen.getByTestId('hanoi-lez-badge')).toHaveTextContent('Hanoi LEZ Green Zone');
    expect(screen.getByTestId('nearest-station-card')).toHaveTextContent(
      'AVES Swap Station - Tràng Tiền (0.4 km)',
    );

    // Standby view when navigation inactive
    rerender(
      <App
        initialSnapshot={createDefaultTelemetrySnapshot({
          navigation: { ...base.navigation, active: false, in_lez_zone: false },
        })}
        disableNetwork
      />,
    );
    expect(screen.getByTestId('nav-standby')).toBeInTheDocument();
    expect(screen.queryByTestId('hanoi-lez-badge')).not.toBeInTheDocument();
  });

  it('TC-KIOSK-07: displays Watchdog AI DEGRADED Fallback amber badge while keeping speedometer and SOC live', () => {
    const base = createDefaultTelemetrySnapshot();
    const degradedSnapshot = createDefaultTelemetrySnapshot({
      vcu: { ...base.vcu, display_speed_kmh: 36, actual_speed_kmh: 34 },
      bms: { ...base.bms, soc_pct: 74.0 },
      ai: {
        ...base.ai,
        status: 'DEGRADED',
        fallback_active: true,
        dynamic_range_km: 66.0,
        linear_range_km: 74.0,
      },
    });

    const { rerender } = render(<App initialSnapshot={degradedSnapshot} disableNetwork />);

    expect(screen.getByTestId('ai-watchdog-badge')).toHaveTextContent('AI DEGRADED - Fallback');
    expect(screen.getByTestId('telltale-ai-warning')).toHaveAttribute('data-active', 'true');
    // Critical driving metrics remain unaffected
    expect(screen.getByTestId('speedometer-value')).toHaveTextContent('36');
    expect(screen.getByTestId('soc-value')).toHaveTextContent('74%');

    // Healthy AI state
    rerender(<App initialSnapshot={base} disableNetwork />);
    expect(screen.getByTestId('ai-watchdog-badge')).toHaveTextContent('AI LIVE');
  });

  it('renders ISO 2575 tell-tale indicator states and negative regenerative power readout accurately', () => {
    const base = createDefaultTelemetrySnapshot();
    const snapshot = createDefaultTelemetrySnapshot({
      vcu: {
        ...base.vcu,
        power_w: -850,
        indicators: {
          left_turn: true,
          right_turn: false,
          high_beam: true,
          ready: true,
          kickstand_down: true,
          brake_active: true,
          charging: false,
        },
      },
      bms: {
        ...base.bms,
        soc_pct: 12.0,
      },
    });

    render(<App initialSnapshot={snapshot} disableNetwork />);

    expect(screen.getByTestId('telltale-left-turn')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('telltale-right-turn')).toHaveAttribute('data-active', 'false');
    expect(screen.getByTestId('telltale-high-beam')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('telltale-kickstand')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('telltale-low-battery')).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('power-readout')).toHaveTextContent('REGEN');
    expect(screen.getByTestId('power-readout')).toHaveTextContent('-0.85 kW');
  });

  it('supports collapsible Demo Control Deck with seamless offline simulator fault injection and recovery', async () => {
    const user = userEvent.setup();
    render(<App disableNetwork />);

    expect(screen.queryByTestId('demo-control-deck')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('demo-deck-toggle-btn'));
    expect(screen.getByTestId('demo-control-deck')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'SPORT' }));
    expect(screen.getByTestId('cockpit-root')).toHaveAttribute('data-drive-mode', 'SPORT');

    await user.click(screen.getByRole('button', { name: 'Overheat 62°C' }));
    expect(screen.getByTestId('critical-fault-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('critical-fault-codes')).toHaveTextContent('BMS_OVERHEAT');

    await user.click(screen.getByRole('button', { name: 'Clear Faults' }));
    expect(screen.queryByTestId('critical-fault-overlay')).not.toBeInTheDocument();
  });

  it('enforces QCVN 14:2024 positive speed bias and QCVN 31:2026 fault logic in LocalCockpitSimulator', () => {
    expect(applyQcvnSpeedBias(0)).toBe(0);
    expect(applyQcvnSpeedBias(34)).toBe(36);
    expect(applyQcvnSpeedBias(50)).toBe(50);

    const sim = new LocalCockpitSimulator();
    const afterFault = sim.applyControl({ fault: 'CELL_IMBALANCE' });
    expect(afterFault.safety.critical_faults).toContain('BMS_CELL_IMBALANCE');
    expect(afterFault.state).toBe('CRITICAL_FAULT');
  });
});
