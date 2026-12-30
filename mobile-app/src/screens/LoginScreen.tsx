/**
 * TDM EV Companion App — Vehicle Pairing & Auth Screen
 * Supports TDM-VN-2027-0001 / 202701 and TDM-VN-2027-0002 / 202702 quick selector,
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
import { TdmMonogram } from '../components/TdmChrome';
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS, TDM_SPACING } from '../theme/theme';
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
      {/* Top Anodized Brand Bar */}
      <View style={styles.brandBand}>
        <TdmMonogram subtitle="EV INSTRUMENT" />
        <View style={styles.titleBlock}>
          <Text style={styles.eyebrow}>SECURE PAIRING</Text>
          <Text style={styles.title}>Vehicle Access</Text>
          <Text style={styles.subtitle}>
            Authenticate with Vehicle ID and Pairing PIN for a strictly scoped HMAC-SHA256 session.
          </Text>
        </View>
      </View>

      {/* Demo Vehicle Selector Strip */}
      <View style={styles.band}>
        <Text style={styles.sectionLabel}>DEMO FLEET PRESETS</Text>
        <View style={styles.presetGrid}>
          {DEMO_VEHICLES.map((preset, index) => {
            const active = vehicleId.trim().toUpperCase() === preset.vehicle_id;
            return (
              <TouchableOpacity
                key={preset.vehicle_id}
                style={[
                  styles.presetCell,
                  index > 0 && styles.presetCellDivider,
                  active && styles.presetCellActive,
                ]}
                onPress={() => handleSelectDemo(preset)}
                activeOpacity={0.8}
              >
                <View style={[styles.presetTopRule, active && styles.presetTopRuleActive]} />
                <Text style={[styles.presetModel, active && styles.presetModelActive]}>
                  {preset.model_name}
                </Text>
                <Text style={styles.presetId}>{preset.vehicle_id}</Text>
                <Text style={styles.presetMeta}>
                  {preset.vehicle_class === 'ELECTRIC_MOPED'
                    ? 'MOPED · <= 50 KM/H'
                    : 'MOTO · <= 85 KM/H'}
                </Text>
                <View style={styles.presetPinRow}>
                  <Text style={styles.presetPinLabel}>PIN</Text>
                  <Text style={[styles.presetPinValue, active && styles.presetPinActive]}>
                    {preset.pin}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Credentials Form Ledger */}
      <View style={styles.band}>
        <Text style={styles.sectionLabel}>CREDENTIALS</Text>

        <View style={styles.fieldGroup}>
          <Text style={styles.inputLabel}>VEHICLE ID</Text>
          <TextInput
            style={styles.input}
            value={vehicleId}
            onChangeText={(text) => {
              setVehicleId(text.toUpperCase());
              setErrorMsg(null);
            }}
            placeholder="TDM-VN-2027-0001"
            placeholderTextColor={TDM_COLORS.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.inputLabel}>PAIRING PIN</Text>
          <TextInput
            style={styles.input}
            value={pin}
            onChangeText={(text) => {
              setPin(text.replace(/[^0-9]/g, ''));
              setErrorMsg(null);
            }}
            placeholder="202701"
            placeholderTextColor={TDM_COLORS.textMuted}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={8}
          />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.inputLabel}>GATEWAY ENDPOINT</Text>
          <TextInput
            style={styles.input}
            value={apiUrl}
            onChangeText={setApiUrl}
            placeholder="http://localhost:8080"
            placeholderTextColor={TDM_COLORS.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.toggleTitle}>Auto Offline Fallback</Text>
            <Text style={styles.toggleHint}>
              Use local simulator if vehicle gateway is unreachable
            </Text>
          </View>
          <Switch
            value={allowOfflineFallback}
            onValueChange={setAllowOfflineFallback}
            trackColor={{ false: TDM_COLORS.borderStrong, true: TDM_COLORS.sageTealBorder }}
            thumbColor={allowOfflineFallback ? TDM_COLORS.sageTeal : TDM_COLORS.textSecondary}
          />
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.toggleTextWrap}>
            <Text style={styles.toggleTitle}>Force Offline Demo</Text>
            <Text style={styles.toggleHint}>
              Preview instrument telemetry without backend server
            </Text>
          </View>
          <Switch
            value={forceOfflineDemo}
            onValueChange={setForceOfflineDemo}
            trackColor={{ false: TDM_COLORS.borderStrong, true: TDM_COLORS.vermilionBorder }}
            thumbColor={forceOfflineDemo ? TDM_COLORS.vermilion : TDM_COLORS.textSecondary}
          />
        </View>

        {lockoutSeconds > 0 && (
          <View style={styles.lockoutBanner}>
            <Text style={styles.lockoutTitle}>HTTP 429 · SECURITY LOCKOUT</Text>
            <Text style={styles.lockoutText}>
              Brute-force protection active. Retry in {lockoutSeconds}s.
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
          activeOpacity={0.82}
        >
          {loading ? (
            <ActivityIndicator color={TDM_COLORS.textPrimary} />
          ) : (
            <Text style={styles.submitButtonText}>
              {forceOfflineDemo ? 'ENTER OFFLINE DEMO' : 'PAIR & SIGN IN'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <Text style={styles.footerNote}>
        LUẬT TTATGTĐB 2024 · QCVN 14:2024 · QCVN 31:2026/BXD · PDPL 2025
      </Text>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: TDM_COLORS.bg,
  },
  content: {
    paddingBottom: 36,
  },
  brandBand: {
    paddingHorizontal: TDM_SPACING.lg,
    paddingTop: TDM_SPACING.lg,
    paddingBottom: TDM_SPACING.lg,
    backgroundColor: TDM_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  titleBlock: {
    marginTop: 22,
  },
  eyebrow: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.vermilion,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 4,
  },
  title: {
    color: TDM_COLORS.textPrimary,
    fontSize: 30,
    fontWeight: '600',
    letterSpacing: -0.6,
    marginBottom: 6,
  },
  subtitle: {
    color: TDM_COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  band: {
    paddingHorizontal: TDM_SPACING.lg,
    paddingVertical: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  sectionLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.1,
    marginBottom: 10,
  },
  presetGrid: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: TDM_COLORS.border,
    borderRadius: TDM_RADIUS.sm,
    backgroundColor: TDM_COLORS.surface,
    overflow: 'hidden',
  },
  presetCell: {
    flex: 1,
    padding: 12,
    position: 'relative',
  },
  presetCellDivider: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
  },
  presetCellActive: {
    backgroundColor: TDM_COLORS.surfaceElevated,
  },
  presetTopRule: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: 'transparent',
  },
  presetTopRuleActive: {
    backgroundColor: TDM_COLORS.vermilion,
  },
  presetModel: {
    color: TDM_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 3,
  },
  presetModelActive: {
    color: TDM_COLORS.white,
  },
  presetId: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '600',
    marginBottom: 4,
  },
  presetMeta: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    letterSpacing: 0.4,
  },
  presetPinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  presetPinLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  presetPinValue: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  presetPinActive: {
    color: TDM_COLORS.vermilion,
  },
  fieldGroup: {
    marginBottom: 12,
  },
  inputLabel: {
    color: TDM_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.9,
    marginBottom: 6,
  },
  input: {
    ...TABULAR_NUMS,
    backgroundColor: TDM_COLORS.surface,
    borderColor: TDM_COLORS.borderStrong,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.sm,
    color: TDM_COLORS.textPrimary,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  toggleTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  toggleTitle: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  toggleHint: {
    color: TDM_COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  errorBanner: {
    backgroundColor: TDM_COLORS.isoRedDark,
    borderColor: TDM_COLORS.isoRedBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoRed,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.xs,
    padding: 12,
    marginTop: 10,
  },
  errorText: {
    color: TDM_COLORS.isoRedText,
    fontSize: 12,
    fontWeight: '600',
  },
  lockoutBanner: {
    backgroundColor: TDM_COLORS.isoAmberDark,
    borderColor: TDM_COLORS.isoAmberBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoAmber,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.xs,
    padding: 12,
    marginTop: 10,
  },
  lockoutTitle: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.isoAmberText,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 2,
  },
  lockoutText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
  },
  submitButton: {
    backgroundColor: TDM_COLORS.vermilion,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  submitButtonDisabled: {
    opacity: 0.45,
  },
  submitButtonText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  footerNote: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    letterSpacing: 0.7,
    textAlign: 'center',
    paddingHorizontal: TDM_SPACING.lg,
    marginTop: TDM_SPACING.md,
  },
});
