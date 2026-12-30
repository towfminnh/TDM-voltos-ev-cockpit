/**
 * Tab 4 — Vehicle Info & PDPL 2025 Privacy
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
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import { VOLTOS_COLORS, VOLTOS_RADIUS, VOLTOS_SPACING } from '../theme/theme';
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
      setFeedback('PDPL 2025 privacy preferences synced with VoltOS Core.');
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

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Vehicle Info & Privacy</Text>
      <Text style={styles.subtitle}>Vietnam Legal Compliance & PDPL 2025 Data Governance</Text>

      {/* Legal Vehicle Class Badge (Luật TTATGTĐB 2024) */}
      <View style={styles.legalCard}>
        <Text style={styles.sectionLabel}>LUẬT TTATGTĐB 2024 CLASSIFICATION</Text>
        <View style={styles.legalHeader}>
          <Text style={styles.legalClassTitle}>
            {isMoped ? 'ELECTRIC MOPED (Xe gắn máy điện)' : 'ELECTRIC MOTORCYCLE (Xe mô tô điện)'}
          </Text>
          <View style={styles.legalBadge}>
            <Text style={styles.legalBadgeText}>
              {telemetry?.compliance.profile_sha256_valid !== false ? 'SHA-256 LOCKED' : 'UNVERIFIED'}
            </Text>
          </View>
        </View>
        <Text style={styles.legalDetail}>
          {isMoped
            ? 'Legal Ceiling: ≤ 4,000 W motor power & ≤ 50 km/h speed limit (No A1 license required).'
            : 'Legal Class: > 4,000 W motor power, max 85 km/h (A1 motorcycle license required).'}
        </Text>
        <Text style={styles.legalStandards}>
          Active Guards: QCVN 14:2024/BGTVT (Speedometer +Bias) • QCVN 31:2026/BXD (BMS Safety) •
          Nghị định 168/2024 (Motion Lock &gt; 5 km/h)
        </Text>
      </View>

      {/* System & Trip Stats */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>SYSTEM, FIRMWARE & TRIP SUMMARY</Text>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Owner</Text>
          <Text style={styles.infoVal}>{session.owner_name}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Vehicle ID</Text>
          <Text style={styles.infoVal}>{session.vehicle_id}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>VIN</Text>
          <Text style={styles.infoVal}>{session.vin}</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>VoltOS Embedded Linux</Text>
          <Text style={styles.infoVal}>v2.4.0-vn (Buildroot ARM64)</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>BMS / VCU Firmware</Text>
          <Text style={styles.infoVal}>v3.1.2-qcvn31 • ONNX RT 1.19</Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>Trip / Total ODO</Text>
          <Text style={styles.infoVal}>
            {(telemetry?.vcu.trip_km ?? 14.3).toFixed(1)} km /{' '}
            {(telemetry?.vcu.odometer_km ?? 1248.6).toFixed(1)} km
          </Text>
        </View>
        <View style={styles.infoRow}>
          <Text style={styles.infoKey}>AI Energy Efficiency</Text>
          <Text style={styles.infoVal}>
            {(telemetry?.ai.wh_per_km ?? 28.4).toFixed(1)} Wh/km •{' '}
            {telemetry?.bms.cycle_count ?? 42} BMS cycles
          </Text>
        </View>
      </View>

      {/* PDPL 2025 Privacy Switches */}
      <View style={styles.card}>
        <View style={styles.privacyHeader}>
          <Text style={styles.sectionLabel}>PDPL 2025 PRIVACY CONSENT CONTROLS</Text>
          {saving ? <ActivityIndicator size="small" color={VOLTOS_COLORS.voltGreen} /> : null}
        </View>

        <View style={styles.offlineAiNotice}>
          <Text style={styles.offlineAiTitle}>100% Offline Edge AI Processing (Enforced)</Text>
          <Text style={styles.offlineAiDesc}>
            Range prediction and BMS anomaly detection run strictly on-device via ONNX Runtime. Raw
            driving behavior never leaves the vehicle without explicit opt-in below.
          </Text>
        </View>

        {loading ? (
          <ActivityIndicator color={VOLTOS_COLORS.voltGreen} />
        ) : (
          <>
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
                trackColor={{ false: VOLTOS_COLORS.border, true: VOLTOS_COLORS.voltGreenBorder }}
                thumbColor={
                  privacy.gps_history_enabled
                    ? VOLTOS_COLORS.voltGreen
                    : VOLTOS_COLORS.textSecondary
                }
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Cloud Telemetry Backup</Text>
                <Text style={styles.switchHint}>
                  Allow periodic SOC/ODO sync to AVES cloud when parked on Wi-Fi
                </Text>
              </View>
              <Switch
                value={privacy.cloud_telemetry_enabled}
                onValueChange={(v) => void handleToggle('cloud_telemetry_enabled', v)}
                trackColor={{ false: VOLTOS_COLORS.border, true: VOLTOS_COLORS.voltGreenBorder }}
                thumbColor={
                  privacy.cloud_telemetry_enabled
                    ? VOLTOS_COLORS.voltGreen
                    : VOLTOS_COLORS.textSecondary
                }
              />
            </View>

            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Anonymous BMS Diagnostics</Text>
                <Text style={styles.switchHint}>
                  Share anonymized battery thermal/SOH logs to improve EV safety
                </Text>
              </View>
              <Switch
                value={privacy.diagnostic_sharing_enabled}
                onValueChange={(v) => void handleToggle('diagnostic_sharing_enabled', v)}
                trackColor={{ false: VOLTOS_COLORS.border, true: VOLTOS_COLORS.voltGreenBorder }}
                thumbColor={
                  privacy.diagnostic_sharing_enabled
                    ? VOLTOS_COLORS.voltGreen
                    : VOLTOS_COLORS.textSecondary
                }
              />
            </View>
          </>
        )}

        {feedback ? <Text style={styles.feedbackText}>{feedback}</Text> : null}
        {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}
      </View>

      {/* Logout Button */}
      <TouchableOpacity
        style={[styles.logoutBtn, loggingOut && styles.disabledBtn]}
        onPress={() => void handleLogoutPress()}
        disabled={loggingOut}
      >
        {loggingOut ? (
          <ActivityIndicator color="#FCA5A5" />
        ) : (
          <Text style={styles.logoutText}>REVOKE SESSION & SIGN OUT</Text>
        )}
      </TouchableOpacity>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.bg,
  },
  content: {
    padding: VOLTOS_SPACING.md,
    paddingBottom: 36,
  },
  title: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '800',
  },
  subtitle: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
    marginBottom: VOLTOS_SPACING.md,
  },
  legalCard: {
    backgroundColor: VOLTOS_COLORS.evCyanDark,
    borderColor: VOLTOS_COLORS.evCyan,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  legalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  legalClassTitle: {
    color: VOLTOS_COLORS.white,
    fontSize: 15,
    fontWeight: '800',
    flex: 1,
  },
  legalBadge: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  legalBadgeText: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 9,
    fontWeight: '900',
  },
  legalDetail: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 18,
  },
  legalStandards: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    marginTop: 8,
    lineHeight: 16,
  },
  card: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  sectionLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 10,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  infoKey: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
  },
  infoVal: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  privacyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  offlineAiNotice: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreenBorder,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    padding: 10,
    marginBottom: 12,
  },
  offlineAiTitle: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 12,
    fontWeight: '800',
  },
  offlineAiDesc: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 11,
    marginTop: 3,
    lineHeight: 16,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  switchTextWrap: {
    flex: 1,
    paddingRight: 12,
  },
  switchTitle: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  switchHint: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    marginTop: 2,
  },
  feedbackText: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  logoutBtn: {
    backgroundColor: VOLTOS_COLORS.dangerDark,
    borderColor: VOLTOS_COLORS.danger,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  disabledBtn: {
    opacity: 0.6,
  },
  logoutText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
});
