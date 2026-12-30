/**
 * Tab 2 — Navigation (Google Maps -> Smart Cockpit)
 * Wraps MapProviderAdapter (Google Directions API + Hanoi LEZ / AVES Swap Station fallback),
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
import { ApiError, VoltOsApiClient } from '../services/apiClient';
import {
  DEFAULT_HANOI_ORIGIN,
  type ComputedRoute,
  type HanoiDestinationPreset,
  type MapProviderAdapter,
} from '../services/mapAdapter';
import { VOLTOS_COLORS, VOLTOS_RADIUS, VOLTOS_SPACING } from '../theme/theme';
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
  ARRIVE: '★',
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
        ? `Streamed Step ${idx + 1}/${targetRoute.steps.length} (${payload.maneuver} • ${payload.street_name}) to Cockpit.`
        : 'Navigation stopped and cleared on Smart Cockpit.'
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
      {/* Header & Map Provider Indicator */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Cockpit Navigation</Text>
          <Text style={styles.subtitle}>Google Maps & Hanoi LEZ Turn-by-Turn Streamer</Text>
        </View>
        <View
          style={[
            styles.providerBadge,
            providerMode === 'GOOGLE_MAPS' ? styles.providerGoogle : styles.providerFallback,
          ]}
        >
          <Text style={styles.providerBadgeText}>
            {providerMode === 'GOOGLE_MAPS' ? 'GOOGLE MAPS' : 'VN FALLBACK'}
          </Text>
        </View>
      </View>

      {/* Custom Search Input */}
      <View style={styles.searchRow}>
        <TextInput
          style={styles.searchInput}
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search Hanoi destination (e.g. Hồ Hoàn Kiếm)..."
          placeholderTextColor={VOLTOS_COLORS.textMuted}
        />
        <TouchableOpacity
          style={styles.searchBtn}
          onPress={() => {
            if (searchQuery.trim()) {
              void handlePlanRoute(searchQuery.trim());
            }
          }}
          disabled={busy}
        >
          <Text style={styles.searchBtnText}>ROUTE</Text>
        </TouchableOpacity>
      </View>

      {/* Quick Hanoi Presets */}
      <Text style={styles.sectionLabel}>HANOI QUICK DESTINATIONS</Text>
      <View style={styles.presetList}>
        {presets.map((preset) => {
          const active = selectedPresetId === preset.id;
          return (
            <TouchableOpacity
              key={preset.id}
              style={[styles.presetChip, active && styles.presetChipActive]}
              onPress={() => void handlePlanRoute(preset)}
              disabled={busy}
            >
              <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                {preset.name}
              </Text>
              {preset.inLezZone ? <Text style={styles.lezMiniTag}>LEZ</Text> : null}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Active Route & Turn-by-Turn Cockpit Card */}
      <View style={styles.routeCard}>
        <View style={styles.routeCardHeader}>
          <Text style={styles.sectionLabel}>TURN-BY-TURN COCKPIT STREAM</Text>
          {route ? (
            <View
              style={[
                styles.lezBadge,
                route.inLezZone ? styles.lezBadgeActive : styles.lezBadgeOutside,
              ]}
            >
              <Text style={styles.lezBadgeText}>
                {route.inLezZone ? 'HANOI LEZ GREEN ZONE' : 'OUTSIDE LEZ'}
              </Text>
            </View>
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

            <View style={styles.routeMetaRow}>
              <Text style={styles.routeMetaText}>
                ETA: {route.totalEtaMin} min ({route.totalDistanceKm} km)
              </Text>
              <Text style={styles.routeMetaText}>
                Step {stepIndex + 1}/{route.steps.length}
              </Text>
            </View>

            <Text style={styles.nearestStationText}>
              Nearest Battery Swap: {route.nearestStation}
            </Text>
          </>
        ) : (
          <Text style={styles.emptyRouteText}>
            Select a Hanoi destination above or tap Start Navigation to compute a route and stream
            live Turn-by-Turn telemetry to the VoltOS Digital Cluster.
          </Text>
        )}

        <View style={styles.controlRow}>
          {!isStreaming ? (
            <TouchableOpacity
              style={[styles.primaryBtn, busy && styles.disabledBtn]}
              onPress={() => void handleStartStreaming()}
              disabled={busy}
            >
              {busy ? (
                <ActivityIndicator color={VOLTOS_COLORS.bg} />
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
              >
                <Text style={styles.primaryBtnText}>
                  {route && stepIndex >= route.steps.length - 1 ? 'ARRIVED' : 'NEXT MANEUVER'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.stopBtn, busy && styles.disabledBtn]}
                onPress={() => void handleStopNavigation()}
                disabled={busy}
              >
                <Text style={styles.stopBtnText}>STOP</Text>
              </TouchableOpacity>
            </>
          )}
        </View>

        {statusMessage ? <Text style={styles.statusMsg}>{statusMessage}</Text> : null}
        {errorMsg ? <Text style={styles.errorMsg}>{errorMsg}</Text> : null}
      </View>

      {/* Nearby AVES Battery Swap Stations */}
      <View style={styles.stationsCard}>
        <Text style={styles.sectionLabel}>AVES BATTERY SWAP STATIONS (HÀ NỘI)</Text>
        {swapStations.map((station) => (
          <View key={station.id} style={styles.stationRow}>
            <View style={styles.stationInfo}>
              <Text style={styles.stationName}>{station.name}</Text>
              <Text style={styles.stationAddr}>
                {station.address} • {station.distanceKm} km
              </Text>
              <Text style={styles.stationSlots}>
                {station.availableBatteries}/{station.totalSlots} charged packs ready
                {station.inLezZone ? ' • LEZ Corridor' : ''}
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
    backgroundColor: VOLTOS_COLORS.bg,
  },
  content: {
    padding: VOLTOS_SPACING.md,
    paddingBottom: 36,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: VOLTOS_SPACING.md,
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
  },
  providerBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: VOLTOS_RADIUS.pill,
    borderWidth: 1,
  },
  providerGoogle: {
    backgroundColor: VOLTOS_COLORS.evCyanDark,
    borderColor: VOLTOS_COLORS.evCyan,
  },
  providerFallback: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreenBorder,
  },
  providerBadgeText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 10,
    fontWeight: '800',
  },
  searchRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: VOLTOS_SPACING.md,
  },
  searchInput: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    color: VOLTOS_COLORS.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  searchBtn: {
    backgroundColor: VOLTOS_COLORS.evCyan,
    borderRadius: VOLTOS_RADIUS.sm,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  searchBtnText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 12,
    fontWeight: '800',
  },
  sectionLabel: {
    color: VOLTOS_COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1,
    marginBottom: 8,
  },
  presetList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: VOLTOS_SPACING.md,
  },
  presetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.pill,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  presetChipActive: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
  },
  presetChipText: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  presetChipTextActive: {
    color: VOLTOS_COLORS.voltGreen,
  },
  lezMiniTag: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 9,
    fontWeight: '900',
  },
  routeCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
    marginBottom: VOLTOS_SPACING.md,
  },
  routeCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  lezBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: VOLTOS_RADIUS.pill,
    borderWidth: 1,
  },
  lezBadgeActive: {
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderColor: VOLTOS_COLORS.voltGreen,
  },
  lezBadgeOutside: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderColor: VOLTOS_COLORS.border,
  },
  lezBadgeText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 10,
    fontWeight: '800',
  },
  maneuverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: 12,
  },
  maneuverIconBox: {
    width: 58,
    height: 58,
    borderRadius: VOLTOS_RADIUS.md,
    backgroundColor: VOLTOS_COLORS.voltGreenDark,
    borderWidth: 1,
    borderColor: VOLTOS_COLORS.voltGreen,
    alignItems: 'center',
    justifyContent: 'center',
  },
  maneuverArrow: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 30,
    fontWeight: '900',
  },
  maneuverBody: {
    flex: 1,
  },
  maneuverDist: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 18,
    fontWeight: '900',
  },
  maneuverStreet: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '700',
  },
  maneuverInstruction: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  routeMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  routeMetaText: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  nearestStationText: {
    color: VOLTOS_COLORS.evCyan,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 12,
  },
  emptyRouteText: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 14,
  },
  controlRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.voltGreen,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  nextStepBtn: {
    flex: 2,
    backgroundColor: VOLTOS_COLORS.voltGreen,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  stopBtn: {
    flex: 1,
    backgroundColor: VOLTOS_COLORS.dangerDark,
    borderColor: VOLTOS_COLORS.danger,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.md,
    paddingVertical: 13,
    alignItems: 'center',
  },
  primaryBtnText: {
    color: VOLTOS_COLORS.bg,
    fontSize: 13,
    fontWeight: '800',
  },
  stopBtnText: {
    color: '#FCA5A5',
    fontSize: 13,
    fontWeight: '800',
  },
  disabledBtn: {
    opacity: 0.6,
  },
  statusMsg: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 12,
    marginTop: 10,
    fontWeight: '600',
  },
  errorMsg: {
    color: '#FCA5A5',
    fontSize: 12,
    marginTop: 10,
    fontWeight: '600',
  },
  stationsCard: {
    backgroundColor: VOLTOS_COLORS.surface,
    borderColor: VOLTOS_COLORS.border,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.lg,
    padding: VOLTOS_SPACING.md,
  },
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: VOLTOS_COLORS.border,
  },
  stationInfo: {
    flex: 1,
    paddingRight: 10,
  },
  stationName: {
    color: VOLTOS_COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  stationAddr: {
    color: VOLTOS_COLORS.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  stationSlots: {
    color: VOLTOS_COLORS.voltGreen,
    fontSize: 11,
    fontWeight: '600',
    marginTop: 3,
  },
  routeHereBtn: {
    backgroundColor: VOLTOS_COLORS.surfaceElevated,
    borderColor: VOLTOS_COLORS.evCyan,
    borderWidth: 1,
    borderRadius: VOLTOS_RADIUS.sm,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  routeHereText: {
    color: VOLTOS_COLORS.evCyan,
    fontSize: 12,
    fontWeight: '800',
  },
});
