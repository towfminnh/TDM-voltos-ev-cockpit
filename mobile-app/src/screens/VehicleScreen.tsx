/**
 * Tab 1 — Vehicle Status & Smart Key (TDM Precision Instrument)
 * Live WebSocket telemetry, oversized SOC % with segmented LFP bar, AI Dynamic Range,
 * tactile Smart Key control, Drive Mode segmented bar (ECO | NORMAL | SPORT),
 * hairline telemetry ledger, and ISO 2575 Critical BMS / Theft alert banners.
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
import { SegmentedSocBar, StatusTag, TdmMonogram } from '../components/TdmChrome';
import {
  ApiError,
  VoltOsApiClient,
  type SocketConnectionState,
} from '../services/apiClient';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS, TDM_SPACING } from '../theme/theme';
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

const MODE_ACCENT: Record<RideMode, string> = {
  ECO: TDM_COLORS.sageTeal,
  NORMAL: TDM_COLORS.slateOptical,
  SPORT: TDM_COLORS.vermilion,
};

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
  const soc = telemetry?.bms.soc_pct ?? 0;
  const currentMode: RideMode = telemetry?.vcu.ride_mode ?? 'NORMAL';

  const socAccent =
    soc <= 20 ? TDM_COLORS.isoRed : soc <= 40 ? TDM_COLORS.isoAmber : TDM_COLORS.textPrimary;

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

  const socketTone =
    socketStatus === 'LIVE' ? 'teal' : socketStatus === 'OFFLINE_DEMO' ? 'neutral' : 'amber';
  const socketLabel =
    socketStatus === 'LIVE'
      ? 'WS LIVE'
      : socketStatus === 'OFFLINE_DEMO'
      ? 'OFFLINE DEMO'
      : socketStatus;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Vehicle Identity Header */}
      <View style={styles.headerBand}>
        <View style={styles.headerLeft}>
          <TdmMonogram compact />
          <View style={styles.identityMeta}>
            <Text style={styles.vehicleModel}>{session.model_name}</Text>
            <Text style={styles.vehicleId}>{session.vehicle_id}</Text>
          </View>
        </View>
        <View style={styles.statusStack}>
          <StatusTag label={socketLabel} tone={socketTone} withDot />
          <StatusTag
            label={telemetry?.ai.status === 'DEGRADED' ? 'AI FALLBACK' : 'ONNX AI'}
            tone={telemetry?.ai.status === 'DEGRADED' ? 'amber' : 'teal'}
          />
        </View>
      </View>

      {/* ISO 2575 Critical BMS Alert Banner */}
      {hasCriticalFault && (
        <View style={styles.criticalBanner}>
          <Text style={styles.criticalTitle}>CRITICAL BMS ALERT · QCVN 31:2026</Text>
          <Text style={styles.criticalBody}>
            Active Faults: {criticalFaults.join(', ')}. Stop safely immediately and request TDM
            Roadside Rescue.
          </Text>
          <TouchableOpacity
            style={styles.rescueButton}
            onPress={onOpenRescueClaim}
            activeOpacity={0.85}
          >
            <Text style={styles.rescueButtonText}>REQUEST ROADSIDE RESCUE</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Push Alert Strip */}
      {latestAlert && !hasCriticalFault && (
        <View style={styles.alertBanner}>
          <Text style={styles.alertTitle}>
            {latestAlert.severity} · {latestAlert.code}
          </Text>
          {latestAlert.message ? (
            <Text style={styles.alertBody}>{latestAlert.message}</Text>
          ) : null}
        </View>
      )}

      {/* Anti-Theft IMU Alarm Banner */}
      {hasTheftAlarm && (
        <View style={styles.theftBanner}>
          <Text style={styles.theftTitle}>ANTI-THEFT ALARM ACTIVE</Text>
          <Text style={styles.theftBody}>
            Unauthorized tilt or shock detected on CAN 0x301 while locked.
          </Text>
          <TouchableOpacity
            style={styles.clearAlarmButton}
            onPress={handleClearTheftAlarm}
            disabled={commandBusy}
            activeOpacity={0.85}
          >
            <Text style={styles.clearAlarmText}>CLEAR ALARM</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Hero SOC % & AI Dynamic Range Fascia */}
      <View style={styles.heroBand}>
        <View style={styles.heroTopRow}>
          <View>
            <Text style={styles.microLabel}>STATE OF CHARGE</Text>
            <View style={styles.socHeroLine}>
              <Text style={[styles.socHeroValue, { color: socAccent }]}>{soc.toFixed(0)}</Text>
              <Text style={styles.socHeroUnit}>%</Text>
            </View>
          </View>
          <View style={styles.rangeCol}>
            <Text style={styles.microLabel}>AI DYNAMIC RANGE</Text>
            <View style={styles.rangeLine}>
              <Text style={styles.rangeValue}>
                {(telemetry?.ai.dynamic_range_km ?? 0).toFixed(1)}
              </Text>
              <Text style={styles.rangeUnit}>km</Text>
            </View>
            <Text style={styles.rangeMeta}>
              LIN {(telemetry?.ai.linear_range_km ?? 0).toFixed(1)} km ·{' '}
              {(telemetry?.ai.wh_per_km ?? 0).toFixed(1)} Wh/km
            </Text>
          </View>
        </View>

        <SegmentedSocBar socPct={soc} segments={20} showScale />

        <View style={styles.bmsStrip}>
          <View style={styles.bmsCell}>
            <Text style={styles.bmsCellLabel}>SOH</Text>
            <Text style={styles.bmsCellValue}>
              {(telemetry?.bms.soh_pct ?? 0).toFixed(1)}%
            </Text>
          </View>
          <View style={[styles.bmsCell, styles.bmsCellBorder]}>
            <Text style={styles.bmsCellLabel}>PACK</Text>
            <Text style={styles.bmsCellValue}>
              {(telemetry?.bms.pack_voltage_v ?? 0).toFixed(1)} V
            </Text>
          </View>
          <View style={[styles.bmsCell, styles.bmsCellBorder]}>
            <Text style={styles.bmsCellLabel}>BMS AI</Text>
            <Text
              style={[
                styles.bmsCellValue,
                telemetry?.ai.bms_ai_status === 'ANOMALY'
                  ? { color: TDM_COLORS.isoRed }
                  : telemetry?.ai.bms_ai_status === 'WARNING'
                  ? { color: TDM_COLORS.isoAmber }
                  : { color: TDM_COLORS.sageTeal },
              ]}
            >
              {telemetry?.ai.bms_ai_status ?? 'NORMAL'}
            </Text>
          </View>
        </View>
      </View>

      {/* Tactile Smart Key Control Band */}
      <View style={styles.band}>
        <View style={styles.keyHeader}>
          <View>
            <Text style={styles.microLabel}>DIGITAL SMART KEY</Text>
            <Text style={styles.stateValue}>{telemetry?.state ?? 'CONNECTING'}</Text>
          </View>
          <StatusTag
            label={isLocked ? 'ARMED / LOCKED' : 'UNLOCKED'}
            tone={isLocked ? 'vermilion' : 'teal'}
            withDot
          />
        </View>

        <View style={styles.keyMetaRow}>
          <Text style={styles.keyMetaText}>SPEED {speed} KM/H</Text>
          <Text style={styles.keyMetaDot}>·</Text>
          <Text style={styles.keyMetaText}>
            KICKSTAND {telemetry?.vcu.indicators.kickstand_down ? 'DOWN' : 'UP'}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.keyToggle,
            isLocked ? styles.keyToggleUnlock : styles.keyToggleLock,
            commandBusy && styles.disabledBtn,
          ]}
          onPress={handleToggleLock}
          disabled={commandBusy}
          activeOpacity={0.82}
        >
          {commandBusy ? (
            <ActivityIndicator color={TDM_COLORS.textPrimary} />
          ) : (
            <View style={styles.keyToggleInner}>
              <View
                style={[
                  styles.keySignalBar,
                  {
                    backgroundColor: isLocked ? TDM_COLORS.sageTeal : TDM_COLORS.vermilion,
                  },
                ]}
              />
              <Text style={styles.keyToggleLabel}>
                {isLocked ? 'UNLOCK VEHICLE' : 'LOCK & ARM IMU'}
              </Text>
              <Text style={styles.keyToggleState}>{isLocked ? 'OPEN' : 'ARM'}</Text>
            </View>
          )}
        </TouchableOpacity>

        {feedback ? (
          <Text style={[styles.feedbackText, feedback.isError && styles.feedbackError]}>
            {feedback.text}
          </Text>
        ) : null}
      </View>

      {/* Drive Mode Segmented Bar (ECO | NORMAL | SPORT) */}
      <View style={styles.band}>
        <Text style={styles.microLabel}>DRIVE MODE</Text>
        <View style={styles.modeTrack}>
          {RIDE_MODES.map((mode, idx) => {
            const selected = currentMode === mode;
            const accent = MODE_ACCENT[mode];
            return (
              <TouchableOpacity
                key={mode}
                style={[
                  styles.modeSegment,
                  idx > 0 && styles.modeDivider,
                  selected && styles.modeSegmentActive,
                ]}
                onPress={() => handleRideMode(mode)}
                disabled={commandBusy}
                activeOpacity={0.8}
              >
                <View
                  style={[
                    styles.modeTopRule,
                    selected && { backgroundColor: accent },
                  ]}
                />
                <Text
                  style={[
                    styles.modeText,
                    selected && { color: accent },
                  ]}
                >
                  {mode}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Hairline Telemetry Ledger (2x2 Matrix) */}
      <View style={styles.ledgerSection}>
        <Text style={styles.ledgerTitle}>TELEMETRY</Text>
        <View style={styles.ledgerRow}>
          <View style={styles.ledgerCell}>
            <Text style={styles.metricLabel}>PACK TEMP</Text>
            <Text
              style={[
                styles.metricValue,
                (telemetry?.bms.pack_temp_c ?? 0) >= 55 && { color: TDM_COLORS.isoRed },
              ]}
            >
              {(telemetry?.bms.pack_temp_c ?? 0).toFixed(1)} °C
            </Text>
            <Text style={styles.metricSub}>
              CELL DELTA {telemetry?.bms.cell_delta_mv ?? 0} mV
            </Text>
          </View>

          <View style={[styles.ledgerCell, styles.ledgerCellRight]}>
            <Text style={styles.metricLabel}>ODOMETER</Text>
            <Text style={styles.metricValue}>
              {(telemetry?.vcu.odometer_km ?? 0).toFixed(1)} km
            </Text>
            <Text style={styles.metricSub}>
              TRIP {(telemetry?.vcu.trip_km ?? 0).toFixed(1)} km
            </Text>
          </View>
        </View>

        <View style={[styles.ledgerRow, styles.ledgerRowBottom]}>
          <View style={styles.ledgerCell}>
            <Text style={styles.metricLabel}>KICKSTAND</Text>
            <Text
              style={[
                styles.metricValue,
                {
                  color: telemetry?.vcu.indicators.kickstand_down
                    ? TDM_COLORS.isoAmber
                    : TDM_COLORS.sageTeal,
                },
              ]}
            >
              {telemetry?.vcu.indicators.kickstand_down ? 'DOWN' : 'UP'}
            </Text>
            <Text style={styles.metricSub}>
              {telemetry?.vcu.indicators.ready ? 'MOTOR READY' : 'STANDBY'}
            </Text>
          </View>

          <View style={[styles.ledgerCell, styles.ledgerCellRight]}>
            <Text style={styles.metricLabel}>POWER / REGEN</Text>
            <Text style={styles.metricValue}>{telemetry?.vcu.power_w ?? 0} W</Text>
            <Text style={styles.metricSub}>
              {telemetry?.bms.cycle_count ?? 0} CYCLES
            </Text>
          </View>
        </View>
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
    paddingBottom: 28,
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
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  identityMeta: {
    justifyContent: 'center',
  },
  vehicleModel: {
    color: TDM_COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  vehicleId: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.6,
    marginTop: 1,
  },
  statusStack: {
    alignItems: 'flex-end',
    gap: 4,
  },
  criticalBanner: {
    backgroundColor: TDM_COLORS.isoRedDark,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.isoRedBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoRed,
    padding: TDM_SPACING.md,
  },
  criticalTitle: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
    marginBottom: 4,
  },
  criticalBody: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    lineHeight: 18,
  },
  rescueButton: {
    marginTop: 10,
    backgroundColor: TDM_COLORS.isoRed,
    borderRadius: TDM_RADIUS.xs,
    paddingVertical: 10,
    alignItems: 'center',
  },
  rescueButtonText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  alertBanner: {
    backgroundColor: TDM_COLORS.isoAmberDark,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.isoAmberBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoAmber,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 10,
  },
  alertTitle: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.isoAmberText,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  alertBody: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    marginTop: 2,
  },
  theftBanner: {
    backgroundColor: TDM_COLORS.isoRedDark,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.isoRedBorder,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.isoAmber,
    padding: TDM_SPACING.md,
  },
  theftTitle: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.isoAmberText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.9,
  },
  theftBody: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    marginTop: 3,
    marginBottom: 10,
  },
  clearAlarmButton: {
    backgroundColor: TDM_COLORS.isoAmber,
    borderRadius: TDM_RADIUS.xs,
    paddingVertical: 9,
    alignItems: 'center',
  },
  clearAlarmText: {
    color: TDM_COLORS.bg,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  heroBand: {
    backgroundColor: TDM_COLORS.surface,
    paddingHorizontal: TDM_SPACING.md,
    paddingTop: TDM_SPACING.lg,
    paddingBottom: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginBottom: 14,
  },
  microLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    marginBottom: 4,
  },
  socHeroLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  socHeroValue: {
    ...TABULAR_NUMS,
    fontSize: 54,
    fontWeight: '600',
    lineHeight: 56,
    letterSpacing: -2,
  },
  socHeroUnit: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 18,
    fontWeight: '600',
    marginLeft: 3,
  },
  rangeCol: {
    alignItems: 'flex-end',
  },
  rangeLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  rangeValue: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 28,
    fontWeight: '600',
    letterSpacing: -0.8,
  },
  rangeUnit: {
    color: TDM_COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    marginLeft: 4,
  },
  rangeMeta: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    marginTop: 2,
  },
  bmsStrip: {
    flexDirection: 'row',
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  bmsCell: {
    flex: 1,
  },
  bmsCellBorder: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
    paddingLeft: 12,
  },
  bmsCellLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 2,
  },
  bmsCellValue: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  band: {
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  keyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  stateValue: {
    color: TDM_COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: 0.4,
  },
  keyMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 14,
  },
  keyMetaText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.8,
  },
  keyMetaDot: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
  },
  keyToggle: {
    height: 48,
    borderRadius: TDM_RADIUS.sm,
    borderWidth: 1,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  keyToggleLock: {
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderColor: TDM_COLORS.vermilionBorder,
  },
  keyToggleUnlock: {
    backgroundColor: TDM_COLORS.sageTealDark,
    borderColor: TDM_COLORS.sageTealBorder,
  },
  keyToggleInner: {
    flexDirection: 'row',
    alignItems: 'center',
    height: '100%',
    paddingRight: 14,
  },
  keySignalBar: {
    width: 4,
    height: '100%',
    marginRight: 14,
  },
  keyToggleLabel: {
    flex: 1,
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  keyToggleState: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  feedbackText: {
    color: TDM_COLORS.sageTeal,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 9,
  },
  feedbackError: {
    color: TDM_COLORS.isoRedText,
  },
  modeTrack: {
    flexDirection: 'row',
    marginTop: 6,
    borderWidth: 1,
    borderColor: TDM_COLORS.border,
    borderRadius: TDM_RADIUS.sm,
    backgroundColor: TDM_COLORS.surface,
    overflow: 'hidden',
  },
  modeSegment: {
    flex: 1,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  modeDivider: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
  },
  modeSegmentActive: {
    backgroundColor: TDM_COLORS.surfaceElevated,
  },
  modeTopRule: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 2,
    backgroundColor: 'transparent',
  },
  modeText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  ledgerSection: {
    paddingTop: TDM_SPACING.md,
  },
  ledgerTitle: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    paddingHorizontal: TDM_SPACING.md,
    marginBottom: 8,
  },
  ledgerRow: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
    backgroundColor: TDM_COLORS.surface,
  },
  ledgerRowBottom: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  ledgerCell: {
    flex: 1,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 14,
  },
  ledgerCellRight: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
  },
  metricLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1,
    marginBottom: 6,
  },
  metricValue: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.4,
  },
  metricSub: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    marginTop: 4,
    letterSpacing: 0.4,
  },
});
