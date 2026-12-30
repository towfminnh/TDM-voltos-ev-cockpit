/**
 * Tab 4 — Vehicle Info & PDPL 2025 Privacy (TDM Precision Instrument)
 * Displays legal vehicle class per Luật TTATGTĐB 2024, OS/Firmware versions, trip summary,
 * PDPL 2025 privacy consent switches (GET/PUT /api/v1/privacy), and Logout control.
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusTag } from '../components/TdmChrome';
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS, TDM_SPACING } from '../theme/theme';
import type { AuthSession, PrivacySettings, TelemetrySnapshot } from '../types/voltos';

export interface ProfileScreenProps {
  apiClient: VoltOsApiClient;
  session: AuthSession;
  telemetry: TelemetrySnapshot | null;
  onLogout: () => Promise<void>;
}

const DEFAULT_PRIVACY: PrivacySettings = {
  gps_history_enabled: false,
  cloud_telemetry_enabled: false,
  diagnostic_sharing_enabled: false,
  offline_ai_only: true,
};

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  apiClient,
  session,
  telemetry,
  onLogout,
}) => {
  const [privacy, setPrivacy] = useState<PrivacySettings>(DEFAULT_PRIVACY);
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [loggingOut, setLoggingOut] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const loadPrivacy = async () => {
      setLoading(true);
      try {
        const res = await apiClient.getPrivacy();
        if (active) {
          setPrivacy({ ...res, offline_ai_only: true });
        }
      } catch {
        if (active) {
          setPrivacy(DEFAULT_PRIVACY);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void loadPrivacy();
    return () => {
      active = false;
    };
  }, [apiClient]);

  const handleToggle = async (
    key: 'gps_history_enabled' | 'cloud_telemetry_enabled' | 'diagnostic_sharing_enabled',
    value: boolean
  ) => {
    const next: PrivacySettings = {
      ...privacy,
      [key]: value,
      offline_ai_only: true,
    };
    setPrivacy(next);
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);

    try {
      const saved = await apiClient.updatePrivacy({
        gps_history_enabled: next.gps_history_enabled,
        cloud_telemetry_enabled: next.cloud_telemetry_enabled,
        diagnostic_sharing_enabled: next.diagnostic_sharing_enabled,
      });
      setPrivacy({ ...saved, offline_ai_only: true });
      setFeedback('PDPL 2025 privacy preferences synced with TDM Core.');
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'Unable to sync privacy preferences.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleLogoutPress = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const isMoped = session.vehicle_class === 'ELECTRIC_MOPED';
  const shaVerified = telemetry?.compliance.profile_sha256_valid !== false;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header Band */}
      <View style={styles.headerBand}>
        <View>
          <Text style={styles.eyebrow}>SYSTEM & LEGAL</Text>
          <Text style={styles.title}>Vehicle & Privacy</Text>
        </View>
        <StatusTag label="PDPL 2025" tone="teal" withDot />
      </View>

      {/* Legal Classification Band (Luật TTATGTĐB 2024) */}
      <View style={styles.legalBand}>
        <View style={styles.legalHeader}>
          <Text style={styles.sectionLabelFlush}>LUẬT TTATGTĐB 2024</Text>
          <StatusTag
            label={shaVerified ? 'SHA-256 LOCKED' : 'UNVERIFIED'}
            tone={shaVerified ? 'teal' : 'red'}
          />
        </View>
        <Text style={styles.legalClassTitle}>
          {isMoped ? 'ELECTRIC MOPED (Xe gắn máy điện)' : 'ELECTRIC MOTORCYCLE (Xe mô tô điện)'}
        </Text>
        <Text style={styles.legalDetail}>
          {isMoped
            ? 'Legal ceiling <= 4,000 W motor power and <= 50 km/h speed limit (No A1 license required).'
            : 'Legal class > 4,000 W motor power, max 85 km/h (A1 motorcycle license required).'}
        </Text>
        <Text style={styles.legalStandards}>
          QCVN 14:2024/BGTVT (Speed +Bias) · QCVN 31:2026/BXD (BMS Safety) · Nghị định 168/2024
          (Motion Lock &gt; 5 km/h)
        </Text>
      </View>

      {/* System, Firmware & Trip Hairline Ledger */}
      <View style={styles.ledgerSection}>
        <Text style={styles.ledgerHeader}>SYSTEM & TRIP SUMMARY</Text>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>OWNER</Text>
          <Text style={styles.infoVal}>{session.owner_name}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>VEHICLE ID</Text>
          <Text style={styles.infoValMono}>{session.vehicle_id}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>VIN</Text>
          <Text style={styles.infoValMono}>{session.vin}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>TDM EMBEDDED OS</Text>
          <Text style={styles.infoValMono}>v2.4.0-vn (ARM64)</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>BMS / VCU FIRMWARE</Text>
          <Text style={styles.infoValMono}>v3.1.2-qcvn31 · ONNX 1.19</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>TRIP / TOTAL ODO</Text>
          <Text style={styles.infoValMono}>
            {(telemetry?.vcu.trip_km ?? 14.3).toFixed(1)} /{' '}
            {(telemetry?.vcu.odometer_km ?? 1248.6).toFixed(1)} km
          </Text>
        </View>
        <View style={[styles.infoRow, styles.infoRowLast]}>
          <Text style={styles.infoKey}>AI EFFICIENCY</Text>
          <Text style={styles.infoValMono}>
            {(telemetry?.ai.wh_per_km ?? 28.4).toFixed(1)} Wh/km ·{' '}
            {telemetry?.bms.cycle_count ?? 42} cyc
          </Text>
        </View>
      </View>

      {/* PDPL 2025 Privacy Controls */}
      <View style={styles.ledgerSection}>
        <View style={styles.privacyHeaderRow}>
          <Text style={styles.sectionLabelFlush}>PDPL 2025 CONSENT CONTROLS</Text>
          {saving ? <ActivityIndicator size="small" color={TDM_COLORS.vermilion} /> : null}
        </View>

        <View style={styles.offlineAiStrip}>
          <Text style={styles.offlineAiTitle}>ON-DEVICE EDGE AI ENFORCED</Text>
          <Text style={styles.offlineAiDesc}>
            Range prediction and BMS anomaly detection execute locally via ONNX Runtime. Raw
            telemetry stays on the vehicle unless opted in below.
          </Text>
        </View>

        {loading ? (
          <View style={styles.privacyLoading}>
            <ActivityIndicator color={TDM_COLORS.vermilion} />
          </View>
        ) : (
          <View style={styles.switchTable}>
            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>GPS Route & Trip History</Text>
                <Text style={styles.switchHint}>
                  Store encrypted trip coordinates for personal mileage analytics
                </Text>
              </View>
              <Switch
                value={privacy.gps_history_enabled}
                onValueChange={(v) => void handleToggle('gps_history_enabled', v)}
                trackColor={{ false: TDM_COLORS.borderStrong, true: TDM_COLORS.vermilionBorder }}
                thumbColor={
                  privacy.gps_history_enabled ? TDM_COLORS.vermilion : TDM_COLORS.textSecondary
                }
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Cloud Telemetry Backup</Text>
                <Text style={styles.switchHint}>
                  Periodic SOC/ODO sync to TDM cloud when parked on Wi-Fi
                </Text>
              </View>
              <Switch
                value={privacy.cloud_telemetry_enabled}
                onValueChange={(v) => void handleToggle('cloud_telemetry_enabled', v)}
                trackColor={{ false: TDM_COLORS.borderStrong, true: TDM_COLORS.vermilionBorder }}
                thumbColor={
                  privacy.cloud_telemetry_enabled
                    ? TDM_COLORS.vermilion
                    : TDM_COLORS.textSecondary
                }
              />
            </View>

            <View style={[styles.switchRow, styles.switchRowLast]}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Anonymous BMS Diagnostics</Text>
                <Text style={styles.switchHint}>
                  Share anonymized thermal/SOH logs to improve EV safety
                </Text>
              </View>
              <Switch
                value={privacy.diagnostic_sharing_enabled}
                onValueChange={(v) => void handleToggle('diagnostic_sharing_enabled', v)}
                trackColor={{ false: TDM_COLORS.borderStrong, true: TDM_COLORS.vermilionBorder }}
                thumbColor={
                  privacy.diagnostic_sharing_enabled
                    ? TDM_COLORS.vermilion
                    : TDM_COLORS.textSecondary
                }
              />
            </View>
          </View>
        )}

        {feedback ? <Text style={styles.feedbackText}>{feedback}</Text> : null}
        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}
      </View>

      {/* Logout Control */}
      <View style={styles.logoutWrap}>
        <TouchableOpacity
          style={[styles.logoutBtn, loggingOut && styles.disabledBtn]}
          onPress={() => void handleLogoutPress()}
          disabled={loggingOut}
          activeOpacity={0.82}
        >
          {loggingOut ? (
            <ActivityIndicator color={TDM_COLORS.isoRedText} />
          ) : (
            <Text style={styles.logoutText}>REVOKE SESSION & SIGN OUT</Text>
          )}
        </TouchableOpacity>
      </View>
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
  headerBand: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 14,
    backgroundColor: TDM_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  eyebrow: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.vermilion,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.3,
  },
  title: {
    color: TDM_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '600',
    letterSpacing: -0.4,
    marginTop: 1,
  },
  legalBand: {
    backgroundColor: TDM_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoBlue,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: TDM_SPACING.md,
  },
  legalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionLabelFlush: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  legalClassTitle: {
    color: TDM_COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 4,
  },
  legalDetail: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  legalStandards: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    marginTop: 8,
    lineHeight: 15,
  },
  ledgerSection: {
    paddingTop: TDM_SPACING.md,
  },
  ledgerHeader: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    paddingHorizontal: TDM_SPACING.md,
    marginBottom: 8,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: TDM_COLORS.surface,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  infoRowLast: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  infoKey: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.9,
  },
  infoVal: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  infoValMono: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  privacyHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: TDM_SPACING.md,
    marginBottom: 8,
  },
  offlineAiStrip: {
    backgroundColor: TDM_COLORS.sageTealDark,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.sageTealBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.sageTeal,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 11,
  },
  offlineAiTitle: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  offlineAiDesc: {
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    marginTop: 3,
    lineHeight: 16,
  },
  privacyLoading: {
    paddingVertical: 20,
    alignItems: 'center',
    backgroundColor: TDM_COLORS.surface,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TDM_COLORS.border,
  },
  switchTable: {
    backgroundColor: TDM_COLORS.surface,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  switchRowLast: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  switchTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  switchTitle: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  switchHint: {
    color: TDM_COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  feedbackText: {
    color: TDM_COLORS.sageTeal,
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: TDM_SPACING.md,
    marginTop: 10,
  },
  errorText: {
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: TDM_SPACING.md,
    marginTop: 10,
  },
  logoutWrap: {
    paddingHorizontal: TDM_SPACING.md,
    marginTop: TDM_SPACING.lg,
  },
  logoutBtn: {
    backgroundColor: TDM_COLORS.isoRedDark,
    borderColor: TDM_COLORS.isoRedBorder,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 14,
    alignItems: 'center',
  },
  disabledBtn: {
    opacity: 0.55,
  },
  logoutText: {
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.3,
  },
});
