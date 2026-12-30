/**
 * VoltOS Companion App — Root Entry & Bottom Tab Navigator
 * Switches cleanly between Vehicle-ID Auth and the 4 authenticated tabs:
 * 1) Vehicle & Smart Key  2) Navigation  3) e-Warranty  4) Info & PDPL Privacy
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
import { VOLTOS_COLORS } from './src/theme/theme';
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
  icon: string;
}

const TABS: readonly TabConfig[] = [
  { id: 'vehicle', label: 'Vehicle', icon: '⚡' },
  { id: 'navigation', label: 'Navigate', icon: '🧭' },
  { id: 'warranty', label: 'Warranty', icon: '🛡️' },
  { id: 'profile', label: 'Privacy', icon: '⚙️' },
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

          {/* Bottom Tab Navigator */}
          <View style={styles.tabBar}>
            {TABS.map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <TouchableOpacity
                  key={tab.id}
                  style={[styles.tabButton, selected && styles.tabButtonActive]}
                  onPress={() => setActiveTab(tab.id)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.tabIcon}>{tab.icon}</Text>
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
    backgroundColor: VOLTOS_COLORS.bg,
  },
  appShell: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.bg,
  },
  screenArea: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: VOLTOS_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: 10,
  },
  tabButtonActive: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
  },
  tabIcon: {
    fontSize: 16,
    marginBottom: 2,
  },
  tabLabel: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  tabLabelActive: {
    color: VOLTOS_COLORS.voltGreen,
  },
});
