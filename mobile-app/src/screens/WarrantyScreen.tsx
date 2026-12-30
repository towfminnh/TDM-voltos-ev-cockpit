/**
 * Tab 3 — e-Warranty & Maintenance
 * Digital e-Warranty card (VIN, Frame/Motor No., Battery Serial, expiry countdown),
 * ODO-based maintenance timeline (1,000 / 5,000 / 10,000 / 15,000 km), service history,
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
import { VOLTOS_COLORS, VOLTOS_RADIUS, VOLTOS_SPACING } from '../theme/theme';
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
  BATTERY: 'Battery Pack',
  MOTOR: 'Drivetrain / Motor',
  ELECTRONICS: 'Cockpit / ECU',
  ROADSIDE_RESCUE: '24/7 Roadside Rescue',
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
      // Graceful fallback to deterministic vehicle warranty snapshot if backend temporarily unavailable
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
      setSubmitMessage(`Claim ${created.claim_id} submitted (${created.status}).`);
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
        <ActivityIndicator color={VOLTOS_COLORS.voltGreen} size="large" />
        <Text style={styles.loadingText}>Loading e-Warranty certificate...</Text>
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
      <Text style={styles.title}>e-Warranty & Service</Text>
      <Text style={styles.subtitle}>Digital Ownership Pass & ODO Maintenance Schedule</Text>

      {/* Digital e-Warranty Pass Card */}
      <View style={styles.passCard}>
        <View style={styles.passHeader}>
          <View>
            <Text style={styles.passEyebrow}>AVES OFFICIAL DIGITAL e-WARRANTY</Text>
            <Text style={styles.passModel}>{session.model_name}</Text>
            <Text style={styles.passOwner}>Owner: {session.owner_name}</Text>
          </View>
          <View style={styles.verifiedBadge}>
            <Text style={styles.verifiedText}>VERIFIED</Text>
          </View>
        </View>

        <View style={styles.serialGrid}>
          <View style={styles.serialItem}>
            <Text style={styles.serialLabel}>VIN</Text>
            <Text style={styles.serialValue}>{activeWarranty.vin}</Text>
          </View>
          <View style={styles.serialItem}>
            <Text style={styles.serialLabel}>CHASSIS / FRAME NO.</Text>
            <Text style={styles.serialValue}>{activeWarranty.frame_no}</Text>
          </View>
          <View style={styles.serialItem}>
            <Text style={styles.serialLabel}>MOTOR SERIAL</Text>
            <Text style={styles.serialValue}>{activeWarranty.motor_no}</Text>
          </View>
          <View style={styles.serialItem}>
            <Text style={styles.serialLabel}>LFP BATTERY SERIAL</Text>
            <Text style={styles.serialValue}>{activeWarranty.battery_serial}</Text>
          </View>
        </View>

        <View style={styles.expiryRow}>
          <View style={styles.expiryBox}>
            <Text style={styles.expiryLabel}>VEHICLE WARRANTY</Text>
            <Text style={styles.expiryDays}>{vehicleDays} days left</Text>
            <Text style={styles.expiryDate}>
              Until {activeWarranty.vehicle_warranty_until} ({vehicleStatus})
            </Text>
          </View>
          <View style={styles.expiryBox}>
            <Text style={styles.expiryLabel}>BATTERY PACK WARRANTY</Text>
            <Text style={styles.expiryDays}>{batteryDays} days left</Text>
            <Text style={styles.expiryDate}>
              Until {activeWarranty.battery_warranty_until} ({batteryStatus})
            </Text>
          </View>
        </View>
      </View>

      {/* ODO Maintenance Timeline */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.sectionLabel}>ODO MAINTENANCE MILESTONES</Text>
          <Text style={styles.odoBadge}>ODO: {effectiveOdo.toFixed(1)} km</Text>
        </View>

        {nextMilestone ? (
          <View style={styles.nextServiceBox}>
            <Text style={styles.nextServiceTitle}>
              Next Service: {nextMilestone.km.toLocaleString()} km ({nextMilestone.title})
            </Text>
            <Text style={styles.nextServiceSub}>
              {nextMilestone.kmRemaining > 0
                ? `${nextMilestone.kmRemaining} km remaining`
                : 'Service due now'}
            </Text>
          </View>
        ) : null}

        {milestones.map((m) => (
          <View key={m.km} style={styles.milestoneRow}>
            <View style={styles.milestoneTop}>
              <Text style={styles.milestoneKm}>{m.km.toLocaleString()} km</Text>
              <View
                style={[
                  styles.milestonePill,
                  m.status === 'COMPLETED'
                    ? styles.pillDone
                    : m.status === 'DUE_SOON' || m.status === 'OVERDUE'
                    ? styles.pillWarn
                    : styles.pillUpcoming,
                ]}
              >
                <Text style={styles.milestonePillText}>{m.status}</Text>
              </View>
            </View>
            <Text style={styles.milestoneTitle}>{m.title}</Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${m.progressPct}%` }]} />
            </View>
          </View>
        ))}
      </View>

      {/* Interactive Warranty & Roadside Rescue Claim Form */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>SUBMIT WARRANTY / ROADSIDE RESCUE CLAIM</Text>
        <View style={styles.categoryWrap}>
          {VALID_WARRANTY_CLAIM_CATEGORIES.map((cat) => {
            const active = category === cat;
            return (
              <TouchableOpacity
                key={cat}
                style={[styles.categoryChip, active && styles.categoryChipActive]}
                onPress={() => setCategory(cat)}
              >
                <Text style={[styles.categoryChipText, active && styles.categoryChipTextActive]}>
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
          placeholder="Describe issue, BMS alert code, or roadside location in Hanoi..."
          placeholderTextColor={VOLTOS_COLORS.textMuted}
          multiline
          numberOfLines={3}
        />

        {errorMessage ? <Text style={styles.errorText}>{errorMessage}</Text> : null}
        {submitMessage ? <Text style={styles.successText}>{submitMessage}</Text> : null}

        <TouchableOpacity
          style={[styles.submitBtn, submitting && styles.disabledBtn]}
          onPress={() => void handleSubmitClaim()}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color={VOLTOS_COLORS.bg} />
          ) : (
            <Text style={styles.submitBtnText}>SUBMIT CLAIM TO AVES SUPPORT</Text>
          )}
        </TouchableOpacity>

        {activeWarranty.claims.length > 0 && (
          <View style={styles.claimsList}>
            <Text style={styles.subHeader}>RECENT CLAIMS</Text>
            {activeWarranty.claims.map((claim) => (
              <View key={claim.claim_id} style={styles.claimRecord}>
                <View style={styles.claimRecordTop}>
                  <Text style={styles.claimId}>
                    {claim.claim_id} • {claim.category}
                  </Text>
                  <Text style={styles.claimStatus}>{claim.status}</Text>
                </View>
                <Text style={styles.claimDesc}>{claim.description}</Text>
              </View>
            ))}
          </View>
        )}
      </View>

      {/* Service History */}
      <View style={styles.card}>
        <Text style={styles.sectionLabel}>SERVICE HISTORY</Text>
        {activeWarranty.service_history.length === 0 ? (
          <Text style={styles.emptyHistory}>No completed service records yet.</Text>
        ) : (
          activeWarranty.service_history.map((entry, idx) => (
            <View key={`${entry.date}-${idx}`} style={styles.historyRow}>
              <Text style={styles.historyDate}>
                {entry.date} • {entry.odo_km.toLocaleString()} km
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
    backgroundColor: VOLTOS_COLORS.bg,
  },
  content: {
    padding: VOLTOS_SPACING.md,
    paddingBottom: 36,
  },
  loadingWrap: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    color: VOLTOS_COLORS.textSecondary,
    marginTop: 12,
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
  passCard: {
    backgroundColor: '#0D221B',
    borderColor: VOLTOS_COLORS.voltGreenBorder,
    borderWidth: 1.5,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  passHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  passEyebrow: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  passModel: {
    color: VOLTOS_COLORS.white,
    fontSize: 20,
    fontWeight: '800',
    marginTop: 3,
  },
  passOwner: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  verifiedBadge: {
    backgroundColor: VOLTOS_COLORS.voltGreen,
    borderRadius: VOLTOS_RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  verifiedText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 10,
    fontWeight: '900',
  },
  serialGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 14,
  },
  serialItem: {
    width: '47%',
  },
  serialLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
  },
  serialValue: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  expiryRow: {
    flexDirection: 'row',
    gap: 10,
  },
  expiryBox: {
    flex: 1,
    backgroundColor: 'rgba(8, 13, 18, 0.65)',
    borderRadius: VOLTOS_RADIUS.md,
    borderWidth: 1,
    borderColor: VOLTOS_COLORS.voltGreenBorder,
    padding: 10,
  },
  expiryLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
  },
  expiryDays: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 3,
  },
  expiryDate: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 10,
    marginTop: 2,
  },
  card: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  sectionLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
  },
  odoBadge: {
    color: VOLTOS_COLORS.evCyan,
    fontSize: 12,
    fontWeight: '800',
  },
  nextServiceBox: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderRadius: VOLTOS_RADIUS.sm,
    padding: 10,
    marginBottom: 12,
    borderLeftWidth: 3,
    borderLeftColor: VOLTOS_COLORS.voltGreen,
  },
  nextServiceTitle: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  nextServiceSub: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  milestoneRow: {
    marginBottom: 12,
  },
  milestoneTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  milestoneKm: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  milestonePill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: VOLTOS_RADIUS.pill,
  },
  pillDone: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
  },
  pillWarn: {
    backgroundColor: VOLTOS_COLORS.amberDark,
  },
  pillUpcoming: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
  },
  milestonePillText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 10,
    fontWeight: '800',
  },
  milestoneTitle: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
    marginBottom: 6,
  },
  progressTrack: {
    height: 6,
    borderRadius: VOLTOS_RADIUS.pill,
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: VOLTOS_COLORS.voltGreen,
  },
  categoryWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },
  categoryChip: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  categoryChipActive: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
  },
  categoryChipText: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  categoryChipTextActive: {
    color: VOLTOS_COLORS.voltGreen,
  },
  claimInput: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    color: VOLTOS_COLORS.textPrimary,
    padding: 12,
    fontSize: 13,
    minHeight: 76,
    textAlignVertical: 'top',
  },
  errorText: {
    color: '#FCA5A5',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 8,
  },
  successText: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
  },
  submitBtn: {
    backgroundColor: VOLTOS_COLORS.voltGreen,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 12,
  },
  disabledBtn: {
    opacity: 0.6,
  },
  submitBtnText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 13,
    fontWeight: '800',
  },
  claimsList: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  subHeader: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 8,
  },
  claimRecord: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderRadius: VOLTOS_RADIUS.sm,
    padding: 10,
    marginBottom: 8,
  },
  claimRecordTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  claimId: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  claimStatus: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 11,
    fontWeight: '800',
  },
  claimDesc: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 4,
  },
  historyRow: {
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  historyDate: {
    color: VOLTOS_COLORS.evCyan,
    fontSize: 12,
    fontWeight: '700',
  },
  historyCenter: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 2,
  },
  historySummary: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  emptyHistory: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 12,
  },
});
