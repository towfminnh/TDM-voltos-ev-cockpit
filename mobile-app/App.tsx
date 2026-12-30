/**
 * TDM EV Companion App — Root Entry & Precision Bottom Tab Bar
 * Switches between Vehicle-ID pairing and 4 instrument tabs:
 * VEHICLE | NAVIGATE | WARRANTY | PROFILE
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { TabIcon } from './src/components/TdmChrome';
import { LoginScreen } from './src/screens/LoginScreen';
import { NavigationScreen } from './src/screens/NavigationScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { VehicleScreen } from './src/screens/VehicleScreen';
import { WarrantyScreen } from './src/screens/WarrantyScreen';
import {
  MobileTelemetrySocket,
  VoltOsApiClient,
  createDemoTelemetrySnapshot,
  type SocketConnectionState,
} from './src/services/apiClient';
import { createMapProviderAdapter } from './src/services/mapAdapter';
import { TDM_COLORS } from './src/theme/theme';
import type {
  AppTab,
  AuthSession,
  MobileAlertEvent,
  TelemetrySnapshot,
  WarrantyClaimCategory,
} from './src/types/voltos';

interface TabConfig {
  id: AppTab;
  label: string;
}

const TABS: readonly TabConfig[] = [
  { id: 'vehicle', label: 'VEHICLE' },
  { id: 'navigation', label: 'NAVIGATE' },
  { id: 'warranty', label: 'WARRANTY' },
  { id: 'profile', label: 'PROFILE' },
] as const;

export default function App(): React.ReactElement {
  const apiClient = useMemo(() => new VoltOsApiClient(), []);
  const mapAdapter = useMemo(() => createMapProviderAdapter(), []);

  const [session, setSession] = useState<AuthSession | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('vehicle');
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [socketStatus, setSocketStatus] = useState<SocketConnectionState>('DISCONNECTED');
  const [latestAlert, setLatestAlert] = useState<MobileAlertEvent | null>(null);
  const [preferredClaimCategory, setPreferredClaimCategory] =
    useState<WarrantyClaimCategory>('BATTERY');

  useEffect(() => {
    if (!session) {
      setTelemetry(null);
      setLatestAlert(null);
      setSocketStatus('DISCONNECTED');
      return undefined;
    }

    setTelemetry(createDemoTelemetrySnapshot(session));

    const socket = new MobileTelemetrySocket(apiClient, {
      onSnapshot: (snap) => setTelemetry(snap),
      onAlert: (alert) => setLatestAlert(alert),
      onStatusChange: (status) => setSocketStatus(status),
    });

    socket.connect();
    return () => {
      socket.disconnect();
    };
  }, [apiClient, session]);

  const handleLoginSuccess = (newSession: AuthSession) => {
    setSession(newSession);
    setActiveTab('vehicle');
  };

  const handleLogout = async () => {
    await apiClient.logout();
    setSession(null);
    setTelemetry(null);
    setLatestAlert(null);
  };

  const handleOpenRescueClaim = () => {
    setPreferredClaimCategory('ROADSIDE_RESCUE');
    setActiveTab('warranty');
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      {!session ? (
        <LoginScreen apiClient={apiClient} onLoginSuccess={handleLoginSuccess} />
      ) : (
        <View style={styles.appShell}>
          <View style={styles.screenArea}>
            {activeTab === 'vehicle' && (
              <VehicleScreen
                apiClient={apiClient}
                session={session}
                telemetry={telemetry}
                socketStatus={socketStatus}
                latestAlert={latestAlert}
                onTelemetryPatched={setTelemetry}
                onOpenRescueClaim={handleOpenRescueClaim}
              />
            )}
            {activeTab === 'navigation' && (
              <NavigationScreen
                apiClient={apiClient}
                mapAdapter={mapAdapter}
                session={session}
              />
            )}
            {activeTab === 'warranty' && (
              <WarrantyScreen
                apiClient={apiClient}
                session={session}
                telemetry={telemetry}
                initialClaimCategory={preferredClaimCategory}
              />
            )}
            {activeTab === 'profile' && (
              <ProfileScreen
                apiClient={apiClient}
                session={session}
                telemetry={telemetry}
                onLogout={handleLogout}
              />
            )}
          </View>

          {/* Architectural Bottom Tab Bar */}
          <View style={styles.tabBar}>
            {TABS.map((tab, index) => {
              const selected = activeTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.tabButton, index > 0 && styles.tabDivider]}
                  onPress={() => setActiveTab(tab.id)}
                  activeOpacity={0.75}
                >
                  <View
                    style={[
                      styles.tabIndicator,
                      selected && styles.tabIndicatorActive,
                    ]}
                  />
                  <TabIcon tab={tab.id} active={selected} />
                  <Text style={[styles.tabLabel, selected && styles.tabLabelActive]}>
                    {tab.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: TDM_COLORS.bg,
  },
  appShell: {
    flex: 1,
    backgroundColor: TDM_COLORS.bg,
  },
  screenArea: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: TDM_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 12,
    position: 'relative',
  },
  tabDivider: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
  },
  tabIndicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: 'transparent',
  },
  tabIndicatorActive: {
    backgroundColor: TDM_COLORS.vermilion,
  },
  tabLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.1,
  },
  tabLabelActive: {
    color: TDM_COLORS.textPrimary,
  },
});
