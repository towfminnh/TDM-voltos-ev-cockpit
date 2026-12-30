/**
 * VoltOS Companion App — Vehicle-ID + PIN Login Screen
 * Supports AVES-VN-2027-0001 / 202701 and AVES-VN-2027-0002 / 202702 quick demo selector,
 * displays 401 attempts_remaining & 429 ACCOUNT_LOCKED countdowns, and offline demo fallback.
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import { VOLTOS_COLORS, VOLTOS_RADIUS, VOLTOS_SPACING } from '../theme/theme';
import { DEMO_VEHICLES, type AuthSession, type DemoVehiclePreset } from '../types/voltos';

export interface LoginScreenProps {
  apiClient: VoltOsApiClient;
  onLoginSuccess: (session: AuthSession) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ apiClient, onLoginSuccess }) => {
  const [vehicleId, setVehicleId] = useState<string>(DEMO_VEHICLES[0].vehicle_id);
  const [pin, setPin] = useState<string>(DEMO_VEHICLES[0].pin);
  const [apiUrl, setApiUrl] = useState<string>(apiClient.getBaseUrl());
  const [allowOfflineFallback, setAllowOfflineFallback] = useState<boolean>(true);
  const [forceOfflineDemo, setForceOfflineDemo] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number>(0);

  useEffect(() => {
    if (lockoutSeconds <= 0) {
      return undefined;
    }
    const timer = setInterval(() => {
      setLockoutSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [lockoutSeconds]);

  const handleSelectDemo = (preset: DemoVehiclePreset) => {
    setVehicleId(preset.vehicle_id);
    setPin(preset.pin);
    setErrorMsg(null);
  };

  const handleSubmit = async () => {
    setErrorMsg(null);
    setLoading(true);
    apiClient.setBaseUrl(apiUrl);

    try {
      const session = await apiClient.login(vehicleId, pin, {
        allowOfflineFallback,
        forceOffline: forceOfflineDemo,
      });
      onLoginSuccess(session);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
        if (err.status === 429 && err.retryAfterSec) {
          setLockoutSeconds(err.retryAfterSec);
        }
      } else {
        setErrorMsg('Unexpected authentication error. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.brandHeader}>
        <View style={styles.brandBadge}>
          <Text style={styles.brandBadgeText}>VOLTOS • AVES VIETNAM</Text>
        </View>
        <Text style={styles.title}>Smart Cockpit Pairing</Text>
        <Text style={styles.subtitle}>
          Authenticate with your Vehicle ID & Pairing PIN to establish a strictly scoped HMAC-SHA256
          session.
        </Text>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>QUICK DEMO VEHICLE SELECTOR</Text>
        <View style={styles.presetRow}>
          {DEMO_VEHICLES.map((preset) => {
            const active = vehicleId.trim().toUpperCase() === preset.vehicle_id;
            return (
              <TouchableOpacity
                key={preset.vehicle_id}
                style={[styles.presetCard, active && styles.presetCardActive]}
                onPress={() => handleSelectDemo(preset)}
                activeOpacity={0.8}
              >
                <Text style={[styles.presetModel, active && styles.presetModelActive]}>
                  {preset.model_name}
                </Text>
                <Text style={styles.presetId}>{preset.vehicle_id}</Text>
                <Text style={styles.presetMeta}>
                  {preset.vehicle_class === 'ELECTRIC_MOPED'
                    ? 'Moped ≤ 50 km/h'
                    : 'Motorcycle ≤ 85 km/h'}
                </Text>
                <Text style={styles.presetPin}>PIN: {preset.pin}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <View style={styles.sectionCard}>
        <Text style={styles.sectionLabel}>VEHICLE CREDENTIALS</Text>

        <Text style={styles.inputLabel}>Vehicle ID</Text>
        <TextInput
          style={styles.input}
          value={vehicleId}
          onChangeText={(text) => {
            setVehicleId(text.toUpperCase());
            setErrorMsg(null);
          }}
          placeholder="AVES-VN-2027-0001"
          placeholderTextColor={VOLTOS_COLORS.textMuted}
          autoCapitalize="characters"
          autoCorrect={false}
        />

        <Text style={styles.inputLabel}>Pairing PIN</Text>
        <TextInput
          style={styles.input}
          value={pin}
          onChangeText={(text) => {
            setPin(text.replace(/[^0-9]/g, ''));
            setErrorMsg(null);
          }}
          placeholder="202701"
          placeholderTextColor={VOLTOS_COLORS.textMuted}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={8}
        />

        <Text style={styles.inputLabel}>Cockpit Gateway URL</Text>
        <TextInput
          style={styles.input}
          value={apiUrl}
          onChangeText={setApiUrl}
          placeholder="http://localhost:8080"
          placeholderTextColor={VOLTOS_COLORS.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.toggleTitle}>Auto Offline Demo Fallback</Text>
            <Text style={styles.toggleHint}>
              Falls back to local simulator if gateway is unreachable
            </Text>
          </View>
          <Switch
            value={allowOfflineFallback}
            onValueChange={setAllowOfflineFallback}
            trackColor={{ false: VOLTOS_COLORS.border, true: VOLTOS_COLORS.voltGreenBorder }}
            thumbColor={allowOfflineFallback ? VOLTOS_COLORS.voltGreen : VOLTOS_COLORS.textSecondary}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.toggleTitle}>Force Offline Demo Mode</Text>
            <Text style={styles.toggleHint}>Preview app immediately without backend server</Text>
          </View>
          <Switch
            value={forceOfflineDemo}
            onValueChange={setForceOfflineDemo}
            trackColor={{ false: VOLTOS_COLORS.border, true: VOLTOS_COLORS.evCyanDark }}
            thumbColor={forceOfflineDemo ? VOLTOS_COLORS.evCyan : VOLTOS_COLORS.textSecondary}
          />
        </View>

        {lockoutSeconds > 0 && (
          <View style={styles.lockoutBanner}>
            <Text style={styles.lockoutTitle}>SECURITY LOCKOUT (HTTP 429)</Text>
            <Text style={styles.lockoutText}>
              Brute-force protection active. Retry allowed in {lockoutSeconds}s.
            </Text>
          </View>
        )}

        {errorMsg && lockoutSeconds === 0 && (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        )}

        <TouchableOpacity
          style={[
            styles.submitButton,
            (loading || lockoutSeconds > 0) && styles.submitButtonDisabled,
          ]}
          onPress={handleSubmit}
          disabled={loading || lockoutSeconds > 0}
          activeOpacity={0.85}
        >
          {loading ? (
            <ActivityIndicator color={VOLTOS_COLORS.bg} />
          ) : (
            <Text style={styles.submitButtonText}>
              {forceOfflineDemo ? 'ENTER OFFLINE DEMO COCKPIT' : 'PAIR & SIGN IN'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <Text style={styles.footerNote}>
        Compliant with Luật TTATGTĐB 2024 • QCVN 14:2024 • QCVN 31:2026/BXD • PDPL 2025
      </Text>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.bg,
  },
  content: {
    padding: VOLTOS_SPACING.lg,
    paddingBottom: 40,
  },
  brandHeader: {
    marginTop: 12,
    marginBottom: VOLTOS_SPACING.lg,
  },
  brandBadge: {
    alignSelf: 'flex-start',
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreenBorder,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginBottom: 10,
  },
  brandBadgeText: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  title: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 28,
    fontWeight: '800',
    marginBottom: 6,
  },
  subtitle: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  sectionCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderRadius: VOLTOS_RADIUS.lg,
    borderWidth: 1,
    borderColor: VOLTOS_COLORS.border,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  sectionLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 12,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 10,
  },
  presetCard: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderRadius: VOLTOS_RADIUS.md,
    borderWidth: 1,
    borderColor: VOLTOS_COLORS.border,
    padding: 12,
  },
  presetCardActive: {
    borderColor: VOLTOS_COLORS.voltGreen,
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
  },
  presetModel: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  presetModelActive: {
    color: VOLTOS_COLORS.voltGreen,
  },
  presetId: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 4,
  },
  presetMeta: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
  },
  presetPin: {
    color: VOLTOS_COLORS.evCyan,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 6,
  },
  inputLabel: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 8,
  },
  input: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  toggleTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  toggleTitle: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  toggleHint: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  errorBanner: {
    backgroundColor: VOLTOS_COLORS.dangerDark,
    borderColor: VOLTOS_COLORS.dangerBorder,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    padding: 12,
    marginTop: 14,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '600',
  },
  lockoutBanner: {
    backgroundColor: VOLTOS_COLORS.amberDark,
    borderColor: VOLTOS_COLORS.amber,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    padding: 12,
    marginTop: 14,
  },
  lockoutTitle: {
    color: VOLTOS_COLORS.amber,
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 2,
  },
  lockoutText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 13,
  },
  submitButton: {
    backgroundColor: VOLTOS_COLORS.voltGreen,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 18,
  },
  submitButtonDisabled: {
    opacity: 0.55,
  },
  submitButtonText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  footerNote: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 8,
  },
});
