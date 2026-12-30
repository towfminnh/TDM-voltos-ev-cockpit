import React, { useEffect, useState } from 'react';
import { AutomotiveCluster } from './components/AutomotiveCluster';
import { BatteryAndAIPanel } from './components/BatteryAndAIPanel';
import { CriticalFaultOverlay } from './components/CriticalFaultOverlay';
import { DemoControlDeck } from './components/DemoControlDeck';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TellTaleBar } from './components/TellTaleBar';
import { TurnByTurnCard } from './components/TurnByTurnCard';
import { useCockpitTelemetry } from './hooks/useCockpitTelemetry';
import type {
  TelemetrySnapshot,
  ThemeMode,
  ThemePreference,
} from './types/telemetry';

export interface AppProps {
  /** Optional initial or test-injected telemetry snapshot */
  initialSnapshot?: TelemetrySnapshot;
  /** Disable network WebSocket/HTTP calls during isolated unit testing */
  disableNetwork?: boolean;
}

export const App: React.FC<AppProps> = ({
  initialSnapshot,
  disableNetwork = false,
}) => {
  const { telemetry, connectionStatus, sendSimControl } = useCockpitTelemetry({
    initialSnapshot,
    disableNetwork,
  });

  const [themePreference, setThemePreference] = useState<ThemePreference>('AUTO');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [demoDeckOpen, setDemoDeckOpen] = useState(false);

  // Auto Day/Night Mode: switches via ambient_lux_pct < 35 with manual override
  const autoTheme: ThemeMode =
    telemetry.vcu.ambient_lux_pct < 35 ? 'night' : 'day';
  const resolvedTheme: ThemeMode =
    themePreference === 'AUTO'
      ? autoTheme
      : themePreference === 'NIGHT'
        ? 'night'
        : 'day';

  // Safety Invariant: Motion Lock (Nghị định 168/2024) when compliance.motion_locked or speed > 5 km/h
  const isMotionLocked =
    telemetry.compliance.motion_locked || telemetry.vcu.display_speed_kmh > 5;

  // Automatically close settings drawer if vehicle enters motion
  useEffect(() => {
    if (isMotionLocked && settingsOpen) {
      setSettingsOpen(false);
    }
  }, [isMotionLocked, settingsOpen]);

  const handleCycleTheme = () => {
    setThemePreference((prev) =>
      prev === 'AUTO' ? 'NIGHT' : prev === 'NIGHT' ? 'DAY' : 'AUTO',
    );
  };

  return (
    <div
      className="cockpit-shell"
      data-theme={resolvedTheme}
      data-drive-mode={telemetry.vcu.ride_mode}
      data-motion-locked={isMotionLocked ? 'true' : 'false'}
      data-testid="cockpit-root"
    >
      <TellTaleBar
        telemetry={telemetry}
        connectionStatus={connectionStatus}
        resolvedTheme={resolvedTheme}
        themePreference={themePreference}
        isMotionLocked={isMotionLocked}
        demoDeckOpen={demoDeckOpen}
        onCycleTheme={handleCycleTheme}
        onOpenSettings={() => {
          if (!isMotionLocked) {
            setSettingsOpen(true);
          }
        }}
        onToggleDemoDeck={() => setDemoDeckOpen((prev) => !prev)}
      />

      <main className="cockpit-main">
        <BatteryAndAIPanel telemetry={telemetry} />
        <AutomotiveCluster telemetry={telemetry} isMotionLocked={isMotionLocked} />
        <TurnByTurnCard navigation={telemetry.navigation} />
      </main>

      <SettingsDrawer
        open={settingsOpen}
        isMotionLocked={isMotionLocked}
        telemetry={telemetry}
        themePreference={themePreference}
        resolvedTheme={resolvedTheme}
        onSelectTheme={setThemePreference}
        onClose={() => setSettingsOpen(false)}
      />

      <DemoControlDeck
        open={demoDeckOpen}
        telemetry={telemetry}
        connectionStatus={connectionStatus}
        onControl={sendSimControl}
      />

      <CriticalFaultOverlay telemetry={telemetry} />
    </div>
  );
};

export default App;
