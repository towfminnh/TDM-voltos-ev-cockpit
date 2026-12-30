/**
 * Tab 2 — Navigation (Google Maps -> TDM Smart Cockpit)
 * Wraps MapProviderAdapter (Google Directions API + Hanoi LEZ / TDM Swap Station fallback),
 * streams live Turn-by-Turn packets to POST /api/v1/navigation/tbt with step controls.
 */

import React, { useMemo, useState } from 'react';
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
  DEFAULT_HANOI_ORIGIN,
  type ComputedRoute,
  type HanoiDestinationPreset,
  type MapProviderAdapter,
} from '../services/mapAdapter';
import { TABULAR_NUMS, TDM_COLORS, TDM_RADIUS, TDM_SPACING } from '../theme/theme';
import type { AuthSession, TurnManeuver } from '../types/voltos';

export interface NavigationScreenProps {
  apiClient: VoltOsApiClient;
  mapAdapter: MapProviderAdapter;
  session: AuthSession;
}

const MANEUVER_ARROWS: Record<TurnManeuver, string> = {
  DEPART: '↑',
  STRAIGHT: '↑',
  TURN_LEFT: '↰',
  TURN_RIGHT: '↱',
  SLIGHT_LEFT: '↖',
  SLIGHT_RIGHT: '↗',
  UTURN: '↺',
  ROUNDABOUT: '⟳',
  ARRIVE: '◎',
};

export const NavigationScreen: React.FC<NavigationScreenProps> = ({
  apiClient,
  mapAdapter,
  session,
}) => {
  const presets = useMemo(() => mapAdapter.getDestinationPresets(), [mapAdapter]);
  const swapStations = useMemo(
    () => mapAdapter.getSwapStations(DEFAULT_HANOI_ORIGIN),
    [mapAdapter]
  );

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(presets[0].id);
  const [route, setRoute] = useState<ComputedRoute | null>(null);
  const [stepIndex, setStepIndex] = useState<number>(0);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const providerMode = mapAdapter.getProviderMode();

  const pushStepToCockpit = async (
    targetRoute: ComputedRoute,
    idx: number,
    active: boolean
  ) => {
    const payload = mapAdapter.buildTbtPayload(session.vehicle_id, targetRoute, idx, active);
    await apiClient.pushNavigationTbt(payload);
    setStatusMessage(
      active
        ? `STEP ${idx + 1}/${targetRoute.steps.length} · ${payload.maneuver} · ${payload.street_name}`
        : 'Navigation cleared on TDM Cockpit.'
    );
  };

  const handlePlanRoute = async (destination: HanoiDestinationPreset | string) => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMessage(null);
    try {
      const computed = await mapAdapter.computeRoute(DEFAULT_HANOI_ORIGIN, destination);
      setRoute(computed);
      setStepIndex(0);
      setIsStreaming(false);
      if (typeof destination !== 'string') {
        setSelectedPresetId(destination.id);
      } else {
        setSelectedPresetId('custom');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to compute route.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartStreaming = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      let activeRoute = route;
      if (!activeRoute) {
        const defaultPreset =
          presets.find((p) => p.id === selectedPresetId) ?? presets[0];
        activeRoute = await mapAdapter.computeRoute(DEFAULT_HANOI_ORIGIN, defaultPreset);
        setRoute(activeRoute);
      }
      setStepIndex(0);
      await pushStepToCockpit(activeRoute, 0, true);
      setIsStreaming(true);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to start cockpit TBT stream.');
    } finally {
      setBusy(false);
    }
  };

  const handleNextStep = async () => {
    if (!route) {
      return;
    }
    const nextIdx = Math.min(stepIndex + 1, route.steps.length - 1);
    setBusy(true);
    setErrorMsg(null);
    try {
      setStepIndex(nextIdx);
      await pushStepToCockpit(route, nextIdx, true);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to advance maneuver.');
    } finally {
      setBusy(false);
    }
  };

  const handleStopNavigation = async () => {
    if (!route) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await pushStepToCockpit(route, stepIndex, false);
      setIsStreaming(false);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Failed to stop navigation.');
    } finally {
      setBusy(false);
    }
  };

  const currentStep = route ? route.steps[Math.min(stepIndex, route.steps.length - 1)] : null;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header Band */}
      <View style={styles.headerBand}>
        <View>
          <Text style={styles.eyebrow}>NAVIGATE</Text>
          <Text style={styles.title}>Cockpit Route</Text>
        </View>
        <StatusTag
          label={providerMode === 'GOOGLE_MAPS' ? 'GOOGLE MAPS' : 'VN FALLBACK'}
          tone={providerMode === 'GOOGLE_MAPS' ? 'blue' : 'teal'}
          withDot
        />
      </View>

      {/* Search & Route Input Band */}
      <View style={styles.band}>
        <View style={styles.searchRow}>
          <TextInput
            style={styles.searchInput}
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Destination in Hanoi (e.g. Hồ Hoàn Kiếm)"
            placeholderTextColor={TDM_COLORS.textMuted}
          />
          <TouchableOpacity
            style={styles.searchBtn}
            onPress={() => {
              if (searchQuery.trim()) {
                void handlePlanRoute(searchQuery.trim());
              }
            }}
            disabled={busy}
            activeOpacity={0.82}
          >
            <Text style={styles.searchBtnText}>ROUTE</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.sectionLabel}>HANOI QUICK DESTINATIONS</Text>
        <View style={styles.presetList}>
          {presets.map((preset) => {
            const active = selectedPresetId === preset.id;
            return (
              <TouchableOpacity
                key={preset.id}
                style={[styles.presetTag, active && styles.presetTagActive]}
                onPress={() => void handlePlanRoute(preset)}
                disabled={busy}
                activeOpacity={0.8}
              >
                <Text style={[styles.presetTagText, active && styles.presetTagTextActive]}>
                  {preset.name}
                </Text>
                {preset.inLezZone ? <Text style={styles.lezMiniTag}>LEZ</Text> : null}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Turn-by-Turn Cockpit Stream Band */}
      <View style={styles.streamBand}>
        <View style={styles.streamHeader}>
          <Text style={styles.sectionLabelFlush}>TURN-BY-TURN STREAM</Text>
          {route ? (
            <StatusTag
              label={route.inLezZone ? 'HANOI LEZ' : 'OUTSIDE LEZ'}
              tone={route.inLezZone ? 'teal' : 'neutral'}
            />
          ) : isStreaming ? (
            <StatusTag label="ACTIVE" tone="vermilion" withDot />
          ) : null}
        </View>

        {currentStep && route ? (
          <>
            <View style={styles.maneuverRow}>
              <View style={styles.maneuverIconBox}>
                <Text style={styles.maneuverArrow}>
                  {MANEUVER_ARROWS[currentStep.maneuver]}
                </Text>
              </View>
              <View style={styles.maneuverBody}>
                <Text style={styles.maneuverDist}>{currentStep.distanceM} m</Text>
                <Text style={styles.maneuverStreet}>{currentStep.streetName}</Text>
                <Text style={styles.maneuverInstruction}>{currentStep.instruction}</Text>
              </View>
            </View>

            <View style={styles.metaLedger}>
              <View style={styles.metaCell}>
                <Text style={styles.metaKey}>ETA</Text>
                <Text style={styles.metaVal}>{route.totalEtaMin} min</Text>
              </View>
              <View style={[styles.metaCell, styles.metaCellBorder]}>
                <Text style={styles.metaKey}>DISTANCE</Text>
                <Text style={styles.metaVal}>{route.totalDistanceKm} km</Text>
              </View>
              <View style={[styles.metaCell, styles.metaCellBorder]}>
                <Text style={styles.metaKey}>STEP</Text>
                <Text style={styles.metaVal}>
                  {stepIndex + 1}/{route.steps.length}
                </Text>
              </View>
            </View>

            <View style={styles.swapHintRow}>
              <Text style={styles.swapHintKey}>NEAREST SWAP</Text>
              <Text style={styles.swapHintVal} numberOfLines={1}>
                {route.nearestStation}
              </Text>
            </View>
          </>
        ) : (
          <Text style={styles.emptyRouteText}>
            Select a Hanoi destination above or tap Start to compute a route and stream live
            Turn-by-Turn telemetry to the TDM Instrument Cluster.
          </Text>
        )}

        <View style={styles.controlRow}>
          {!isStreaming ? (
            <TouchableOpacity
              style={[styles.primaryBtn, busy && styles.disabledBtn]}
              onPress={() => void handleStartStreaming()}
              disabled={busy}
              activeOpacity={0.82}
            >
              {busy ? (
                <ActivityIndicator color={TDM_COLORS.textPrimary} />
              ) : (
                <Text style={styles.primaryBtnText}>START & STREAM TO COCKPIT</Text>
              )}
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.nextStepBtn, busy && styles.disabledBtn]}
                onPress={() => void handleNextStep()}
                disabled={busy || !route || stepIndex >= route.steps.length - 1}
                activeOpacity={0.82}
              >
                <Text style={styles.primaryBtnText}>
                  {route && stepIndex >= route.steps.length - 1 ? 'ARRIVED' : 'NEXT MANEUVER'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.stopBtn, busy && styles.disabledBtn]}
                onPress={() => void handleStopNavigation()}
                disabled={busy}
                activeOpacity={0.82}
              >
                <Text style={styles.stopBtnText}>STOP</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {statusMessage ? <Text style={styles.statusMsg}>{statusMessage}</Text> : null}
        {errorMsg ? <Text style={styles.errorMsg}>{errorMsg}</Text> : null}
      </View>

      {/* Nearby TDM Swap Stations Ledger */}
      <View style={styles.ledgerSection}>
        <Text style={styles.ledgerHeader}>TDM SWAP STATIONS · HÀ NỘI</Text>
        {swapStations.map((station, index) => (
          <View
            key={station.id}
            style={[
              styles.stationRow,
              index === swapStations.length - 1 && styles.stationRowLast,
            ]}
          >
            <View style={styles.stationInfo}>
              <View style={styles.stationTitleLine}>
                <Text style={styles.stationName}>{station.name}</Text>
                {station.inLezZone ? <Text style={styles.lezMiniTag}>LEZ</Text> : null}
              </View>
              <Text style={styles.stationAddr}>
                {station.address} · {station.distanceKm} km
              </Text>
              <Text style={styles.stationSlots}>
                {station.availableBatteries}/{station.totalSlots} PACKS READY
              </Text>
            </View>
            <TouchableOpacity
              style={styles.routeHereBtn}
              onPress={() =>
                void handlePlanRoute({
                  id: station.id,
                  name: station.name,
                  address: station.address,
                  coordinates: station.coordinates,
                  inLezZone: station.inLezZone,
                  category: 'SWAP_STATION',
                })
              }
              activeOpacity={0.8}
            >
              <Text style={styles.routeHereText}>GO</Text>
            </TouchableOpacity>
          </View>
        ))}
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
  band: {
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  searchRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  searchInput: {
    flex: 1,
    backgroundColor: TDM_COLORS.surface,
    borderColor: TDM_COLORS.borderStrong,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.sm,
    color: TDM_COLORS.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
  },
  searchBtn: {
    backgroundColor: TDM_COLORS.vermilion,
    borderRadius: TDM_RADIUS.sm,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  searchBtnText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  sectionLabel: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
    marginBottom: 8,
  },
  sectionLabelFlush: {
    color: TDM_COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 1.1,
  },
  presetList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  presetTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: TDM_COLORS.surface,
    borderColor: TDM_COLORS.border,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.xs,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  presetTagActive: {
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderColor: TDM_COLORS.vermilion,
  },
  presetTagText: {
    color: TDM_COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  presetTagTextActive: {
    color: TDM_COLORS.textPrimary,
  },
  lezMiniTag: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  streamBand: {
    backgroundColor: TDM_COLORS.surface,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: TDM_SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  streamHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  maneuverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 14,
  },
  maneuverIconBox: {
    width: 58,
    height: 58,
    borderRadius: TDM_RADIUS.sm,
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: TDM_COLORS.borderStrong,
    borderLeftWidth: 3,
    borderLeftColor: TDM_COLORS.vermilion,
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverArrow: {
    color: TDM_COLORS.textPrimary,
    fontSize: 28,
    fontWeight: '700',
  },
  maneuverBody: {
    flex: 1,
  },
  maneuverDist: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.vermilion,
    fontSize: 18,
    fontWeight: '700',
  },
  maneuverStreet: {
    color: TDM_COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '600',
    marginTop: 1,
  },
  maneuverInstruction: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  metaLedger: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: TDM_COLORS.border,
    paddingVertical: 10,
  },
  metaCell: {
    flex: 1,
  },
  metaCellBorder: {
    borderLeftWidth: 1,
    borderLeftColor: TDM_COLORS.border,
    paddingLeft: 12,
  },
  metaKey: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 1,
  },
  metaVal: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
    marginTop: 2,
  },
  swapHintRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  swapHintKey: {
    color: TDM_COLORS.textMuted,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  swapHintVal: {
    color: TDM_COLORS.sageTeal,
    fontSize: 11,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  emptyRouteText: {
    color: TDM_COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 14,
  },
  controlRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 6,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: TDM_COLORS.vermilion,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  nextStepBtn: {
    flex: 2,
    backgroundColor: TDM_COLORS.vermilion,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  stopBtn: {
    flex: 1,
    backgroundColor: TDM_COLORS.isoRedDark,
    borderColor: TDM_COLORS.isoRed,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.sm,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  stopBtnText: {
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.1,
  },
  disabledBtn: {
    opacity: 0.5,
  },
  statusMsg: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 11,
    marginTop: 10,
    fontWeight: '600',
  },
  errorMsg: {
    color: TDM_COLORS.isoRedText,
    fontSize: 11,
    marginTop: 10,
    fontWeight: '600',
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
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: TDM_COLORS.surface,
    paddingHorizontal: TDM_SPACING.md,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: TDM_COLORS.border,
  },
  stationRowLast: {
    borderBottomWidth: 1,
    borderBottomColor: TDM_COLORS.border,
  },
  stationInfo: {
    flex: 1,
    paddingRight: 12,
  },
  stationTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stationName: {
    color: TDM_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  stationAddr: {
    color: TDM_COLORS.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  stationSlots: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.sageTeal,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginTop: 4,
  },
  routeHereBtn: {
    backgroundColor: TDM_COLORS.surfaceElevated,
    borderColor: TDM_COLORS.borderStrong,
    borderWidth: 1,
    borderRadius: TDM_RADIUS.xs,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  routeHereText: {
    ...TABULAR_NUMS,
    color: TDM_COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
  },
});
