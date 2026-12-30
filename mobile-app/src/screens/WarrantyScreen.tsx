/**
 * Tab 3 — e-Warranty & Maintenance (TDM Precision Instrument)
 * Digital ownership booklet (VIN, Frame/Motor No., Battery Serial, expiry countdown),
 * ODO-based maintenance ledger (1,000 / 5,000 / 10,000 / 15,000 km), service history,
 * and interactive Warranty / Roadside Rescue Claim form (POST /api/v1/warranty/claim).
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusTag } from '../components/TdmChrome';
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import {
  VALID_WARRANTY_CLAIM_CATEGORIES,
  buildMaintenanceMilestones,
  buildOfflineWarrantyData,
  calculateRemainingWarrantyDays,
  getNextMaintenanceMilestone,
  getWarrantyStatus,
  validateWarrantyClaim,
} from '../services/warrantyService';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS, TDM_SPACING } from '../theme/theme';
import type {
  AuthSession,
  TelemetrySnapshot,
  WarrantyClaimCategory,
  WarrantyResponse,
} from '../types/voltos';

export interface WarrantyScreenProps {
  apiClient: VoltOsApiClient;
  session: AuthSession;
  telemetry: TelemetrySnapshot | null;
  initialClaimCategory?: WarrantyClaimCategory;
}

const CATEGORY_LABELS: Record<WarrantyClaimCategory, string> = {
  BATTERY: 'BATTERY PACK',
  MOTOR: 'DRIVETRAIN',
  ELECTRONICS: 'COCKPIT / ECU',
  ROADSIDE_RESCUE: 'ROADSIDE RESCUE',
};

export const WarrantyScreen: React.FC<WarrantyScreenProps> = ({
  apiClient,
  session,
  telemetry,
  initialClaimCategory = 'BATTERY',
}) => {
  const [warranty, setWarranty] = useState<WarrantyResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [category, setCategory] = useState<WarrantyClaimCategory>(initialClaimCategory);
  const [description, setDescription] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitMessage, setSubmitMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    setCategory(initialClaimCategory);
  }, [initialClaimCategory]);

  const loadWarranty = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await apiClient.getWarranty();
      setWarranty(data);
    } catch {
      setWarranty(buildOfflineWarrantyData(session, telemetry?.vcu.odometer_km ?? 1248.6));
    } finally {
      setLoading(false);
    }
  }, [apiClient, session, telemetry?.vcu.odometer_km]);

  useEffect(() => {
    void loadWarranty();
  }, [loadWarranty]);

  const handleSubmitClaim = async () => {
    setSubmitMessage(null);
    setErrorMessage(null);

    const validation = validateWarrantyClaim(category, description);
    if (!validation.valid) {
      setErrorMessage(validation.error ?? 'Invalid claim details.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await apiClient.submitWarrantyClaim(category, description);
      setSubmitMessage(`CLAIM ${created.claim_id} SUBMITTED (${created.status}).`);
      setDescription('');
      setWarranty((prev) =>
        prev
          ? {
              ...prev,
              claims: [
                {
                  claim_id: created.claim_id,
                  vehicle_id: session.vehicle_id,
                  category,
                  description: description.trim(),
                  status: created.status,
                  created_at: created.created_at,
                },
                ...prev.claims,
              ],
            }
          : prev
      );
    } catch (err) {
      setErrorMessage(
        err instanceof ApiError ? err.message : 'Unable to submit warranty claim right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !warranty) {
    return (
      <View style={styles.loadingWrap}>
        <ActivityIndicator color={TDM_COLORS.vermilion} size="large" />
        <Text style={styles.loadingText}>LOADING e-WARRANTY...</Text>
      </View>
    );
  }

  const activeWarranty =
    warranty ?? buildOfflineWarrantyData(session, telemetry?.vcu.odometer_km ?? 1248.6);
  const effectiveOdo = telemetry?.vcu.odometer_km ?? activeWarranty.odo_km;
  const vehicleDays = calculateRemainingWarrantyDays(activeWarranty.vehicle_warranty_until);
  const batteryDays = calculateRemainingWarrantyDays(activeWarranty.battery_warranty_until);
  const vehicleStatus = getWarrantyStatus(activeWarranty.vehicle_warranty_until);
  const batteryStatus = getWarrantyStatus(activeWarranty.battery_warranty_until);

  const milestones = buildMaintenanceMilestones(
    effectiveOdo,
    activeWarranty.maintenance_milestones
  );
  const nextMilestone = getNextMaintenanceMilestone(
    effectiveOdo,
    activeWarranty.maintenance_milestones
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header Band */}
      <View style={styles.headerBand}>
        <View>
          <Text style={styles.eyebrow}>OWNERSHIP</Text>
          <Text style={styles.title}>e-Warranty & Service</Text>
        </View>
        <StatusTag label="WARRANTY ACTIVE" tone="teal" withDot />
      </View>

      {/* Digital Ownership Certificate Band */}
      <View style={styles.passBand}>
        <View style={styles.passAccentStripe} />
        <View style={styles.passHeader}>
          <View>
            <Text style={styles.passEyebrow}>TDM OFFICIAL e-WARRANTY</Text>
            <Text style={styles.passModel}>{session.model_name}</Text>
            <Text style={styles.passOwner}>{session.owner_name}</Text>
          </View>
          <StatusTag label="VERIFIED" tone="teal" />
        </View>

        <View style={styles.serialLedger}>
          <View style={styles.serialRow}>
            <View style={styles.serialCell}>
              <Text style={styles.serialLabel}>VIN</Text>
              <Text style={styles.serialValue}>{activeWarranty.vin}</Text>
            </View>
            <View style={[styles.serialCell, styles.serialCellRight]}>
              <Text style={styles.serialLabel}>FRAME NO.</Text>
              <Text style={styles.serialValue}>{activeWarranty.frame_no}</Text>
            </View>
          </View>
          <View style={styles.serialRow}>
            <View style={styles.serialCell}>
              <Text style={styles.serialLabel}>MOTOR SERIAL</Text>
              <Text style={styles.serialValue}>{activeWarranty.motor_no}</Text>
            </View>
            <View style={[styles.serialCell, styles.serialCellRight]}>
              <Text style={styles.serialLabel}>LFP BATTERY SERIAL</Text>
              <Text style={styles.serialValue}>{activeWarranty.battery_serial}</Text>
            </View>
          </View>
        </View>

        <View style={styles.expiryStrip}>
          <View style={styles.expiryCell}>
            <Text style={styles.expiryLabel}>VEHICLE WARRANTY</Text>
            <Text style={styles.expiryDays}>{vehicleDays} d</Text>
            <Text style={styles.expiryDate}>
              {activeWarranty.vehicle_warranty_until} · {vehicleStatus}
            </Text>
          </View>
          <View style={[styles.expiryCell, styles.expiryCellRight]}>
            <Text style={styles.expiryLabel}>BATTERY PACK</Text>
            <Text style={styles.expiryDays}>{batteryDays} d</Text>
            <Text style={styles.expiryDate}>
              {activeWarranty.battery_warranty_until} · {batteryStatus}
            </Text>
          </View>
        </View>
      </View>

      {/* ODO Maintenance Milestones Ledger */}
      <View style={styles.ledgerSection}>
        <View style={styles.ledgerTitleRow}>
          <Text style={styles.sectionLabelFlush}>MAINTENANCE SCHEDULE</Text>
          <Text style={styles.odoReadout}>ODO {effectiveOdo.toFixed(1)} KM</Text>
        </View>

        {nextMilestone ? (
          <View style={styles.nextServiceBand}>
            <View style={styles.nextServiceText}>
              <Text style={styles.nextServiceTitle}>
                Next: {nextMilestone.km.toLocaleString()} km · {nextMilestone.title}
              </Text>
              <Text style={styles.nextServiceSub}>
                {nextMilestone.kmRemaining > 0
                  ? `${nextMilestone.kmRemaining} km remaining`
                  : 'Service due now'}
              </Text>
            </View>
          </View>
        ) : null}

        {milestones.map((m, idx) => (
          <View
            key={m.km}
            style={[
              styles.milestoneRow,
              idx === milestones.length - 1 && styles.milestoneRowLast,
            ]}
          >
            <View style={styles.milestoneTop}>
              <Text style={styles.milestoneKm}>{m.km.toLocaleString()} km</Text>
              <StatusTag
                label={m.status}
                tone={
                  m.status === 'COMPLETED'
                    ? 'teal'
                    : m.status === 'DUE_SOON' || m.status === 'OVERDUE'
                    ? 'amber'
                    : 'neutral'
                }
              />
            </View>
            <Text style={styles.milestoneTitle}>{m.title}</Text>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${m.progressPct}%`,
                    backgroundColor:
                      m.status === 'COMPLETED'
                        ? TDM_COLORS.sageTeal
                        : m.status === 'OVERDUE' || m.status === 'DUE_SOON'
                        ? TDM_COLORS.isoAmber
                        : TDM_COLORS.vermilion,
                  },
                ]}
              />
            </View>
          </View>
        ))}
      </View>

      {/* Claim & Roadside Rescue Form Band */}
      <View style={styles.band}>
        <Text style={styles.sectionLabel}>WARRANTY / ROADSIDE RESCUE CLAIM</Text>
        <View style={styles.categoryGrid}>
          {VALID_WARRANTY_CLAIM_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <TouchableOpacity
                key={cat}
                style={[styles.categoryBtn, active && styles.categoryBtnActive]}
                onPress={() => setCategory(cat)}
                activeOpacity={0.8}
              >
                <Text style={[styles.categoryBtnText, active && styles.categoryBtnTextActive]}>
                  {CATEGORY_LABELS[cat]}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TextInput
          style={styles.claimInput}
          value={description}
          onChangeText={(txt) => {
            setDescription(txt);
            setErrorMessage(null);
          }}
          placeholder="Describe issue, BMS fault code, or roadside location in Hanoi..."
          placeholderTextColor={TDM_COLORS.textMuted}
          multiline
          numberOfLines={3}
        />

        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
        {submitMessage ? <Text style={styles.successText}>{submitMessage}</Text> : null}

        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.disabledBtn]}
          onPress={() => void handleSubmitClaim()}
          disabled={submitting}
          activeOpacity={0.82}
        >
          {submitting ? (
            <ActivityIndicator color={TDM_COLORS.textPrimary} />
          ) : (
            <Text style={styles.submitBtnText}>SUBMIT CLAIM TO TDM SUPPORT</Text>
          )}
        </TouchableOpacity>

        {activeWarranty.claims.length > 0 && (
          <View style={styles.claimsList}>
            <Text style={styles.subHeader}>RECENT CLAIMS</Text>
            {activeWarranty.claims.map((claim) => (
              <View key={claim.claim_id} style={styles.claimRecord}>
                <View style={styles.claimRecordTop}>
                  <Text style={styles.claimId}>
                    {claim.claim_id} · {claim.category}
                  </Text>
                  <Text style={styles.claimStatus}>{claim.status}</Text>
                </View>
                <Text style={styles.claimDesc}>{claim.description}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Service History Ledger */}
      <View style={styles.ledgerSection}>
        <Text style={styles.ledgerHeaderPad}>SERVICE HISTORY</Text>
        {activeWarranty.service_history.length === 0 ? (
          <Text style={styles.emptyHistory}>No completed service records yet.</Text>
        ) : (
          activeWarranty.service_history.map((entry, idx) => (
            <View
              key={`${entry.date}-${idx}`}
              style={[
                styles.historyRow,
                idx === activeWarranty.service_history.length - 1 && styles.historyRowLast,
              ]}
            >
              <Text style={styles.historyDate}>
                {entry.date} · {entry.odo_km.toLocaleString()} KM
              </Text>
              <Text style={styles.historyCenter}>{entry.service_center}</Text>
              <Text style={styles.historySummary}>{entry.summary}</Text>
            </View>
          ))
        )}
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
    paddingBottom: 32,
  },
  loadingWrap: {
    flex: 1,
    backgroundColor: TDM_COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 11,
    letterSpacing: 1.2,
    marginTop: 12,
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
  passBand: {
    backgroundColor: TDM_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
    position: 'relative',
  },
  passAccentStripe: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: 3,
    backgroundColor: TDM_COLORS.vermilion,
  },
  passHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingHorizontal: TDM_SPACING.md,
    paddingLeft: TDM_SPACING.md + 4,
    paddingTop: TDM_SPACING.md,
    paddingBottom: 12,
  },
  passEyebrow: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
  },
  passModel: {
    color: TDM_COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '600',
    marginTop: 3,
  },
  passOwner: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  serialLedger: {
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  serialRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  serialCell: {
    flex: 1,
    paddingHorizontal: TDM_SPACING.md,
    paddingLeft: TDM_SPACING.md + 4,
    paddingVertical: 10,
  },
  serialCellRight: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
    paddingLeft: TDM_SPACING.md,
  },
  serialLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  serialValue: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 3,
  },
  expiryStrip: {
    flexDirection: 'row',
    backgroundColor: TDM_COLORS.surfaceElevated,
  },
  expiryCell: {
    flex: 1,
    paddingHorizontal: TDM_SPACING.md,
    paddingLeft: TDM_SPACING.md + 4,
    paddingVertical: 12,
  },
  expiryCellRight: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
    paddingLeft: TDM_SPACING.md,
  },
  expiryLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  expiryDays: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 22,
    fontWeight: '600',
    marginTop: 2,
  },
  expiryDate: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    marginTop: 2,
  },
  ledgerSection: {
    paddingTop: TDM_SPACING.md,
  },
  ledgerTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: TDM_SPACING.md,
    marginBottom: 8,
  },
  ledgerHeaderPad: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    paddingHorizontal: TDM_SPACING.md,
    marginBottom: 8,
  },
  sectionLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    marginBottom: 10,
  },
  sectionLabelFlush: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  odoReadout: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  nextServiceBand: {
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.vermilion,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 11,
  },
  nextServiceText: {},
  nextServiceTitle: {
    color: TDM_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '600',
  },
  nextServiceSub: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.vermilion,
    fontSize: 10,
    fontWeight: '700',
    marginTop: 2,
  },
  milestoneRow: {
    backgroundColor: TDM_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 12,
  },
  milestoneRowLast: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  milestoneTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  milestoneKm: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  milestoneTitle: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 3,
    marginBottom: 8,
  },
  progressTrack: {
    height: 3,
    backgroundColor: TDM_COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
  band: {
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  categoryBtn: {
    backgroundColor: TDM_COLORS.surface,
    borderColor: TDM_COLORS.border,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.xs,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  categoryBtnActive: {
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderColor: TDM_COLORS.vermilion,
  },
  categoryBtnText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.7,
  },
  categoryBtnTextActive: {
    color: TDM_COLORS.vermilion,
  },
  claimInput: {
    backgroundColor: TDM_COLORS.surface,
    borderColor: TDM_COLORS.borderStrong,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.sm,
    color: TDM_COLORS.textPrimary,
    padding: 12,
    fontSize: 13,
    minHeight: 78,
    textAlignVertical: 'top',
  },
  errorText: {
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 8,
  },
  successText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 8,
  },
  submitBtn: {
    backgroundColor: TDM_COLORS.vermilion,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  disabledBtn: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  claimsList: {
    marginTop: 16,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
    paddingTop: 12,
  },
  subHeader: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1,
    marginBottom: 8,
  },
  claimRecord: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  claimRecordTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  claimId: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
  },
  claimStatus: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  claimDesc: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 3,
  },
  historyRow: {
    backgroundColor: TDM_COLORS.surface,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  historyRowLast: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  historyDate: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  historyCenter: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    marginTop: 3,
  },
  historySummary: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  emptyHistory: {
    color: TDM_COLORS.textMuted,
    fontSize: 12,
    paddingHorizontal: TDM_SPACING.md,
    paddingBottom: 12,
  },
});
