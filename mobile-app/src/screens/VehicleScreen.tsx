/**
 * Tab 1 — Vehicle Status & Smart Key
 * Live WebSocket telemetry, SOC/SOH/AI Dynamic Range/Temp/ODO/Kickstand cards,
 * Remote Lock/Unlock button, Theft Alarm & Critical BMS Alert banners.
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  ApiError,
  VoltOsApiClient,
  type SocketConnectionState,
} from '../services/apiClient';
import { VOLTOS_COLORS, VOLTOS_RADIUS, VOLTOS_SPACING } from '../theme/theme';
import type {
  AuthSession,
  MobileAlertEvent,
  RideMode,
  TelemetrySnapshot,
} from '../types/voltos';

export interface VehicleScreenProps {
  apiClient: VoltOsApiClient;
  session: AuthSession;
  telemetry: TelemetrySnapshot | null;
  socketStatus: SocketConnectionState;
  latestAlert: MobileAlertEvent | null;
  onTelemetryPatched: (updater: (prev: TelemetrySnapshot | null) => TelemetrySnapshot | null) => void;
  onOpenRescueClaim: () => void;
}

const RIDE_MODES: readonly RideMode[] = ['ECO', 'NORMAL', 'SPORT'];

export const VehicleScreen: React.FC<VehicleScreenProps> = ({
  apiClient,
  session,
  telemetry,
  socketStatus,
  latestAlert,
  onTelemetryPatched,
  onOpenRescueClaim,
}) => {
  const [commandBusy, setCommandBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ text: string; isError: boolean } | null>(null);

  const isLocked = telemetry?.safety.locked ?? false;
  const hasTheftAlarm = telemetry?.safety.theft_alarm ?? false;
  const criticalFaults = telemetry?.safety.critical_faults ?? [];
  const hasCriticalFault = criticalFaults.length > 0;
  const speed = telemetry?.vcu.display_speed_kmh ?? 0;

  const handleToggleLock = async () => {
    setCommandBusy(true);
    setFeedback(null);
    const nextCmd = isLocked ? 'UNLOCK' : 'LOCK';

    try {
      const res = await apiClient.sendVehicleCommand(nextCmd);
      const nowLocked = res.locked ?? !isLocked;
      onTelemetryPatched((prev) =>
        prev
          ? {
              ...prev,
              state: nowLocked ? 'LOCKED' : 'PARKED',
              safety: {
                ...prev.safety,
                locked: nowLocked,
                theft_alarm: nowLocked ? prev.safety.theft_alarm : false,
              },
            }
          : prev
      );
      setFeedback({
        text: nowLocked
          ? 'Smart Key LOCKED — Anti-theft IMU armed.'
          : 'Smart Key UNLOCKED — Ready to ride.',
        isError: false,
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to send Smart Key command.';
      setFeedback({ text: message, isError: true });
    } finally {
      setCommandBusy(false);
    }
  };

  const handleClearTheftAlarm = async () => {
    setCommandBusy(true);
    setFeedback(null);
    try {
      await apiClient.sendVehicleCommand('CLEAR_THEFT_ALARM');
      onTelemetryPatched((prev) =>
        prev
          ? {
              ...prev,
              state: prev.safety.locked ? 'LOCKED' : 'PARKED',
              safety: { ...prev.safety, theft_alarm: false },
            }
          : prev
      );
      setFeedback({ text: 'Anti-theft vibration alarm cleared.', isError: false });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Failed to clear theft alarm.';
      setFeedback({ text: message, isError: true });
    } finally {
      setCommandBusy(false);
    }
  };

  const handleRideMode = async (mode: RideMode) => {
    setCommandBusy(true);
    setFeedback(null);
    try {
      await apiClient.sendVehicleCommand('SET_MODE', mode);
      onTelemetryPatched((prev) =>
        prev ? { ...prev, vcu: { ...prev.vcu, ride_mode: mode } } : prev
      );
      setFeedback({ text: `Drive mode switched to ${mode}.`, isError: false });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Unable to update ride mode.';
      setFeedback({ text: message, isError: true });
    } finally {
      setCommandBusy(false);
    }
  };

  const soc = telemetry?.bms.soc_pct ?? 0;
  const socColor =
    soc <= 20 ? VOLTOS_COLORS.danger : soc <= 40 ? VOLTOS_COLORS.amber : VOLTOS_COLORS.voltGreen;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Vehicle Header & Live Link Badges */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.vehicleModel}>{session.model_name}</Text>
          <Text style={styles.vehicleId}>{session.vehicle_id}</Text>
        </View>
        <View style={styles.badgeStack}>
          <View
            style={[
              styles.statusPill,
              socketStatus === 'LIVE'
                ? styles.pillGreen
                : socketStatus === 'OFFLINE_DEMO'
                ? styles.pillCyan
                : styles.pillAmber,
            ]}
          >
            <Text style={styles.statusPillText}>
              {socketStatus === 'LIVE'
                ? '● WS LIVE'
                : socketStatus === 'OFFLINE_DEMO'
                ? '● OFFLINE DEMO'
                : `● ${socketStatus}`}
            </Text>
          </View>
          <View
            style={[
              styles.statusPill,
              telemetry?.ai.status === 'DEGRADED' ? styles.pillAmber : styles.pillGreen,
            ]}
          >
            <Text style={styles.statusPillText}>
              {telemetry?.ai.status === 'DEGRADED' ? 'AI FALLBACK' : 'ONNX AI LIVE'}
            </Text>
          </View>
        </View>
      </View>

      {/* Critical BMS Alert Banner (QCVN 31:2026/BXD) */}
      {hasCriticalFault && (
        <View style={styles.criticalBanner}>
          <Text style={styles.criticalTitle}>CRITICAL BMS SAFETY ALERT (QCVN 31:2026)</Text>
          <Text style={styles.criticalBody}>
            Active Faults: {criticalFaults.join(', ')}. Stop safely immediately and contact AVES
            Roadside Rescue.
          </Text>
          <TouchableOpacity style={styles.rescueButton} onPress={onOpenRescueClaim}>
            <Text style={styles.rescueButtonText}>REQUEST ROADSIDE RESCUE</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Push Alert Notification */}
      {latestAlert && !hasCriticalFault && (
        <View style={styles.alertBanner}>
          <Text style={styles.alertTitle}>
            [{latestAlert.severity}] {latestAlert.code}
          </Text>
          {latestAlert.message ? (
            <Text style={styles.alertBody}>{latestAlert.message}</Text>
          ) : null}
        </View>
      )}

      {/* Anti-Theft IMU Alarm Banner */}
      {hasTheftAlarm && (
        <View style={styles.theftBanner}>
          <View style={styles.theftHeader}>
            <Text style={styles.theftTitle}>ANTI-THEFT VIBRATION ALARM ACTIVE</Text>
            <Text style={styles.theftBody}>
              Unauthorized tilt or shock detected on CAN 0x301 while locked.
            </Text>
          </View>
          <TouchableOpacity
            style={styles.clearAlarmButton}
            onPress={handleClearTheftAlarm}
            disabled={commandBusy}
          >
            <Text style={styles.clearAlarmText}>CLEAR ALARM</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Smart Key Hero Card */}
      <View style={styles.heroCard}>
        <View style={styles.heroTopRow}>
          <View>
            <Text style={styles.cardEyebrow}>DIGITAL SMART KEY</Text>
            <Text style={styles.stateTitle}>{telemetry?.state ?? 'CONNECTING...'}</Text>
            <Text style={styles.stateSub}>
              Speed: {speed} km/h • Kickstand:{' '}
              {telemetry?.vcu.indicators.kickstand_down ? 'DOWN (Parked)' : 'UP (Ready)'}
            </Text>
          </View>
          <View style={[styles.lockBadge, isLocked ? styles.lockBadgeLocked : styles.lockBadgeOpen]}>
            <Text style={styles.lockBadgeText}>{isLocked ? 'LOCKED' : 'UNLOCKED'}</Text>
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.smartKeyButton,
            isLocked ? styles.smartKeyUnlock : styles.smartKeyLock,
            commandBusy && styles.disabledBtn,
          ]}
          onPress={handleToggleLock}
          disabled={commandBusy}
          activeOpacity={0.85}
        >
          {commandBusy ? (
            <ActivityIndicator color={VOLTOS_COLORS.bg} />
          ) : (
            <Text style={styles.smartKeyButtonText}>
              {isLocked ? 'UNLOCK VEHICLE (SMART KEY)' : 'REMOTE LOCK & ARM IMU'}
            </Text>
          )}
        </TouchableOpacity>

        {feedback && (
          <Text style={[styles.feedbackText, feedback.isError && styles.feedbackError]}>
            {feedback.text}
          </Text>
        )}
      </View>

      {/* Primary Battery & AI Dynamic Range Card */}
      <View style={styles.batteryCard}>
        <View style={styles.batteryTopRow}>
          <View>
            <Text style={styles.cardEyebrow}>BATTERY SOC & EDGE AI RANGE</Text>
            <Text style={[styles.bigSoc, { color: socColor }]}>{soc.toFixed(1)}%</Text>
          </View>
          <View style={styles.aiRangeBlock}>
            <Text style={styles.aiRangeLabel}>AI Dynamic Range</Text>
            <Text style={styles.aiRangeValue}>
              {(telemetry?.ai.dynamic_range_km ?? 0).toFixed(1)} km
            </Text>
            <Text style={styles.aiRangeSub}>
              Linear: {(telemetry?.ai.linear_range_km ?? 0).toFixed(1)} km •{' '}
              {(telemetry?.ai.wh_per_km ?? 0).toFixed(1)} Wh/km
            </Text>
          </View>
        </View>

        <View style={styles.socTrack}>
          <View
            style={[
              styles.socFill,
              { width: `${Math.max(2, Math.min(100, soc))}%`, backgroundColor: socColor },
            ]}
          />
        </View>

        <View style={styles.bmsSubRow}>
          <Text style={styles.bmsSubItem}>
            SOH: {(telemetry?.bms.soh_pct ?? 0).toFixed(1)}%
          </Text>
          <Text style={styles.bmsSubItem}>
            Voltage: {(telemetry?.bms.pack_voltage_v ?? 0).toFixed(1)} V
          </Text>
          <Text style={styles.bmsSubItem}>
            BMS AI: {telemetry?.ai.bms_ai_status ?? 'NORMAL'}
          </Text>
        </View>
      </View>

      {/* Telemetry Metric Grid */}
      <View style={styles.grid}>
        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>PACK TEMP</Text>
          <Text
            style={[
              styles.metricValue,
              (telemetry?.bms.pack_temp_c ?? 0) >= 55 && { color: VOLTOS_COLORS.danger },
            ]}
          >
            {(telemetry?.bms.pack_temp_c ?? 0).toFixed(1)} °C
          </Text>
          <Text style={styles.metricSub}>
            Cell Δ: {telemetry?.bms.cell_delta_mv ?? 0} mV
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>ODOMETER</Text>
          <Text style={styles.metricValue}>
            {(telemetry?.vcu.odometer_km ?? 0).toFixed(1)} km
          </Text>
          <Text style={styles.metricSub}>
            Trip: {(telemetry?.vcu.trip_km ?? 0).toFixed(1)} km
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>KICKSTAND</Text>
          <Text
            style={[
              styles.metricValue,
              {
                color: telemetry?.vcu.indicators.kickstand_down
                  ? VOLTOS_COLORS.amber
                  : VOLTOS_COLORS.voltGreen,
              },
            ]}
          >
            {telemetry?.vcu.indicators.kickstand_down ? 'DOWN' : 'UP'}
          </Text>
          <Text style={styles.metricSub}>
            {telemetry?.vcu.indicators.ready ? 'Motor Ready' : 'Standby'}
          </Text>
        </View>

        <View style={styles.metricCard}>
          <Text style={styles.metricLabel}>POWER / REGEN</Text>
          <Text style={styles.metricValue}>{telemetry?.vcu.power_w ?? 0} W</Text>
          <Text style={styles.metricSub}>
            Cycles: {telemetry?.bms.cycle_count ?? 0}
          </Text>
        </View>
      </View>

      {/* Drive Mode Selector */}
      <View style={styles.modeCard}>
        <Text style={styles.cardEyebrow}>DRIVE MODE CONTROL</Text>
        <View style={styles.modeRow}>
          {RIDE_MODES.map((mode) => {
            const selected = telemetry?.vcu.ride_mode === mode;
            return (
              <TouchableOpacity
                key={mode}
                style={[styles.modePill, selected && styles.modePillActive]}
                onPress={() => handleRideMode(mode)}
                disabled={commandBusy}
              >
                <Text style={[styles.modePillText, selected && styles.modePillTextActive]}>
                  {mode}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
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
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: VOLTOS_SPACING.md,
  },
  vehicleModel: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '800',
  },
  vehicleId: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  badgeStack: {
    alignItems: 'flex-end',
    gap: 6,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: VOLTOS_RADIUS.pill,
    borderWidth: 1,
  },
  pillGreen: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreenBorder,
  },
  pillCyan: {
    backgroundColor: VOLTOS_COLORS.evCyanDark,
    borderColor: VOLTOS_COLORS.evCyan,
  },
  pillAmber: {
    backgroundColor: VOLTOS_COLORS.amberDark,
    borderColor: VOLTOS_COLORS.amber,
  },
  statusPillText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  criticalBanner: {
    backgroundColor: VOLTOS_COLORS.dangerDark,
    borderColor: VOLTOS_COLORS.danger,
    borderWidth: 1.5,
    borderRadius: VOLTOS_RADIUS.md,
    padding: 14,
    marginBottom: VOLTOS_SPACING.md,
  },
  criticalTitle: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '900',
    marginBottom: 4,
  },
  criticalBody: {
    color: VOLTOS_COLORS.white,
    fontSize: 13,
    lineHeight: 18,
  },
  rescueButton: {
    marginTop: 10,
    backgroundColor: VOLTOS_COLORS.danger,
    borderRadius: VOLTOS_RADIUS.sm,
    paddingVertical: 10,
    alignItems: 'center',
  },
  rescueButtonText: {
    color: VOLTOS_COLORS.white,
    fontSize: 12,
    fontWeight: '800',
  },
  alertBanner: {
    backgroundColor: VOLTOS_COLORS.amberDark,
    borderColor: VOLTOS_COLORS.amber,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.md,
    padding: 12,
    marginBottom: VOLTOS_SPACING.md,
  },
  alertTitle: {
    color: VOLTOS_COLORS.amber,
    fontSize: 12,
    fontWeight: '800',
  },
  alertBody: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    marginTop: 2,
  },
  theftBanner: {
    backgroundColor: '#3B1206',
    borderColor: VOLTOS_COLORS.amber,
    borderWidth: 1.5,
    borderRadius: VOLTOS_RADIUS.md,
    padding: 14,
    marginBottom: VOLTOS_SPACING.md,
  },
  theftHeader: {
    marginBottom: 10,
  },
  theftTitle: {
    color: VOLTOS_COLORS.amber,
    fontSize: 13,
    fontWeight: '900',
  },
  theftBody: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    marginTop: 4,
  },
  clearAlarmButton: {
    backgroundColor: VOLTOS_COLORS.amber,
    borderRadius: VOLTOS_RADIUS.sm,
    paddingVertical: 9,
    alignItems: 'center',
  },
  clearAlarmText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 12,
    fontWeight: '800',
  },
  heroCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardEyebrow: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 4,
  },
  stateTitle: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '800',
  },
  stateSub: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 3,
  },
  lockBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: VOLTOS_RADIUS.sm,
    borderWidth: 1,
  },
  lockBadgeLocked: {
    backgroundColor: VOLTOS_COLORS.amberDark,
    borderColor: VOLTOS_COLORS.amber,
  },
  lockBadgeOpen: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
  },
  lockBadgeText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
  },
  smartKeyButton: {
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 14,
    alignItems: 'center',
  },
  smartKeyLock: {
    backgroundColor: VOLTOS_COLORS.evCyan,
  },
  smartKeyUnlock: {
    backgroundColor: VOLTOS_COLORS.voltGreen,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  smartKeyButtonText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  feedbackText: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
  },
  feedbackError: {
    color: '#FCA5A5',
  },
  batteryCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  batteryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: 12,
  },
  bigSoc: {
    fontSize: 36,
    fontWeight: '900',
  },
  aiRangeBlock: {
    alignItems: 'flex-end',
  },
  aiRangeLabel: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  aiRangeValue: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '800',
  },
  aiRangeSub: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
  },
  socTrack: {
    height: 10,
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderRadius: VOLTOS_RADIUS.pill,
    overflow: 'hidden',
    marginBottom: 12,
  },
  socFill: {
    height: '100%',
    borderRadius: VOLTOS_RADIUS.pill,
  },
  bmsSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  bmsSubItem: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: VOLTOS_SPACING.md,
  },
  metricCard: {
    width: '48%',
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.md,
    padding: 14,
  },
  metricLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
    marginBottom: 6,
  },
  metricValue: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '800',
  },
  metricSub: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    marginTop: 4,
  },
  modeCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  modePill: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: VOLTOS_RADIUS.sm,
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: VOLTOS_COLORS.border,
    alignItems: 'center',
  },
  modePillActive: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
  },
  modePillText: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '800',
  },
  modePillTextActive: {
    color: VOLTOS_COLORS.voltGreen,
  },
});
