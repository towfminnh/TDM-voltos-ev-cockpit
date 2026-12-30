/**
 * VoltOS Navigation MapProviderAdapter
 * Supports real Google Maps Directions API when EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is configured,
 * with automatic fallback to Hanoi LEZ & AVES Battery Swap Station route simulation.
 */

import type {
  NavigationProvider,
  NavigationTbtRequest,
  TurnManeuver,
} from '../types/voltos';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface HanoiDestinationPreset {
  id: string;
  name: string;
  address: string;
  coordinates: GeoPoint;
  inLezZone: boolean;
  category: 'LANDMARK' | 'LEZ_CORE' | 'UNIVERSITY' | 'SERVICE_HUB' | 'SWAP_STATION';
}

export interface SwapStation {
  id: string;
  name: string;
  address: string;
  coordinates: GeoPoint;
  availableBatteries: number;
  totalSlots: number;
  inLezZone: boolean;
}

export interface RouteStep {
  maneuver: TurnManeuver;
  instruction: string;
  streetName: string;
  distanceM: number;
  durationMin: number;
  endLocation: GeoPoint;
  inLezZone: boolean;
}

export interface ComputedRoute {
  provider: NavigationProvider;
  fallbackReason?: string;
  origin: GeoPoint;
  destinationName: string;
  destinationCoords: GeoPoint;
  totalDistanceKm: number;
  totalEtaMin: number;
  inLezZone: boolean;
  nearestStation: string;
  steps: RouteStep[];
}

export interface MapProviderAdapter {
  getProviderMode(): NavigationProvider;
  computeRoute(origin: GeoPoint, destination: HanoiDestinationPreset | string): Promise<ComputedRoute>;
  buildTbtPayload(
    vehicleId: string,
    route: ComputedRoute,
    stepIndex: number,
    active?: boolean
  ): NavigationTbtRequest;
  getDestinationPresets(): readonly HanoiDestinationPreset[];
  getSwapStations(referencePoint?: GeoPoint): Array<SwapStation & { distanceKm: number }>;
}

/**
 * Default Rider Origin: Vinaconex 459C Bạch Mai, Hai Bà Trưng, Hà Nội
 */
export const DEFAULT_HANOI_ORIGIN: GeoPoint = {
  lat: 20.9964,
  lng: 105.8505,
};

/**
 * Hanoi Low Emission Zone (LEZ) Geofence — Hoàn Kiếm & Cửa Nam inner historic core.
 * Electric 2-wheelers (0% tailpipe emission) are permitted inside LEZ green corridors.
 */
const HANOI_LEZ_BOUNDS = {
  minLat: 21.0215,
  maxLat: 21.0385,
  minLng: 105.8395,
  maxLng: 105.8605,
} as const;

export const HANOI_DESTINATION_PRESETS: readonly HanoiDestinationPreset[] = [
  {
    id: 'hoan-kiem',
    name: 'Hồ Hoàn Kiếm, Hà Nội',
    address: 'Đinh Tiên Hoàng, Hoàn Kiếm, Hà Nội',
    coordinates: { lat: 21.0285, lng: 105.8542 },
    inLezZone: true,
    category: 'LEZ_CORE',
  },
  {
    id: 'cua-nam',
    name: 'Phố Cửa Nam, Hoàn Kiếm',
    address: 'Ngã năm Cửa Nam, Hoàn Kiếm, Hà Nội',
    coordinates: { lat: 21.0289, lng: 105.8428 },
    inLezZone: true,
    category: 'LEZ_CORE',
  },
  {
    id: 'bach-khoa',
    name: 'ĐH Bách Khoa Hà Nội',
    address: 'Số 1 Đại Cồ Việt, Hai Bà Trưng, Hà Nội',
    coordinates: { lat: 21.0054, lng: 105.8431 },
    inLezZone: false,
    category: 'UNIVERSITY',
  },
  {
    id: 'vinaconex-bach-mai',
    name: 'Vinaconex 459C Bạch Mai',
    address: '459C Bạch Mai, Hai Bà Trưng, Hà Nội',
    coordinates: { lat: 20.9964, lng: 105.8505 },
    inLezZone: false,
    category: 'SERVICE_HUB',
  },
  {
    id: 'swap-trang-tien',
    name: 'AVES Swap Station - Tràng Tiền',
    address: '24 Tràng Tiền, Hoàn Kiếm, Hà Nội',
    coordinates: { lat: 21.0252, lng: 105.8554 },
    inLezZone: true,
    category: 'SWAP_STATION',
  },
] as const;

export const AVES_SWAP_STATIONS: readonly SwapStation[] = [
  {
    id: 'aves-trang-tien',
    name: 'AVES Swap Station - Tràng Tiền',
    address: '24 Tràng Tiền, Hoàn Kiếm, Hà Nội',
    coordinates: { lat: 21.0252, lng: 105.8554 },
    availableBatteries: 9,
    totalSlots: 12,
    inLezZone: true,
  },
  {
    id: 'aves-cua-nam',
    name: 'AVES Swap Station - Cửa Nam',
    address: '15 Cửa Nam, Hoàn Kiếm, Hà Nội',
    coordinates: { lat: 21.0286, lng: 105.8432 },
    availableBatteries: 7,
    totalSlots: 10,
    inLezZone: true,
  },
  {
    id: 'aves-dai-co-viet',
    name: 'AVES Swap Station - Đại Cồ Việt',
    address: '18 Đại Cồ Việt, Hai Bà Trưng, Hà Nội',
    coordinates: { lat: 21.0074, lng: 105.8458 },
    availableBatteries: 11,
    totalSlots: 12,
    inLezZone: false,
  },
  {
    id: 'aves-bach-mai',
    name: 'AVES Swap Station - 459C Bạch Mai',
    address: '459C Bạch Mai, Hai Bà Trưng, Hà Nội',
    coordinates: { lat: 20.9964, lng: 105.8505 },
    availableBatteries: 8,
    totalSlots: 10,
    inLezZone: false,
  },
] as const;

/**
 * Computes great-circle distance in kilometers via the Haversine formula.
 */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return Number((2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))).toFixed(2));
}

/**
 * Checks if a GPS coordinate lies inside Hanoi's Low Emission Zone (Hoàn Kiếm / Cửa Nam).
 */
export function isPointInHanoiLez(point: GeoPoint): boolean {
  return (
    point.lat >= HANOI_LEZ_BOUNDS.minLat &&
    point.lat <= HANOI_LEZ_BOUNDS.maxLat &&
    point.lng >= HANOI_LEZ_BOUNDS.minLng &&
    point.lng <= HANOI_LEZ_BOUNDS.maxLng
  );
}

/**
 * Finds the nearest AVES Swap Station to a given coordinate.
 */
export function findNearestSwapStation(point: GeoPoint): {
  station: SwapStation;
  distanceKm: number;
  formattedLabel: string;
} {
  let bestStation = AVES_SWAP_STATIONS[0];
  let bestDistance = haversineKm(point, bestStation.coordinates);

  for (let i = 1; i < AVES_SWAP_STATIONS.length; i += 1) {
    const candidate = AVES_SWAP_STATIONS[i];
    const dist = haversineKm(point, candidate.coordinates);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestStation = candidate;
    }
  }

  const rounded = Math.max(0.1, Number(bestDistance.toFixed(1)));
  return {
    station: bestStation,
    distanceKm: rounded,
    formattedLabel: `${bestStation.name} (${rounded.toFixed(1)} km)`,
  };
}

/**
 * Maps Google Maps maneuver strings to VoltOS canonical TurnManeuver enum.
 */
export function mapGoogleManeuver(maneuver?: string): TurnManeuver {
  if (!maneuver) {
    return 'STRAIGHT';
  }
  const normalized = maneuver.toLowerCase();
  if (normalized.includes('uturn')) {
    return 'UTURN';
  }
  if (normalized.includes('roundabout')) {
    return 'ROUNDABOUT';
  }
  if (normalized.includes('slight-left') || normalized.includes('keep-left')) {
    return 'SLIGHT_LEFT';
  }
  if (normalized.includes('slight-right') || normalized.includes('keep-right')) {
    return 'SLIGHT_RIGHT';
  }
  if (normalized.includes('left')) {
    return 'TURN_LEFT';
  }
  if (normalized.includes('right')) {
    return 'TURN_RIGHT';
  }
  return 'STRAIGHT';
}

/**
 * Strips HTML markup from Google Directions `html_instructions`.
 */
export function stripHtmlInstructions(html: string): string {
  return html
    .replace(/<div[^>]*>/gi, ' — ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface GoogleDirectionsStepRaw {
  html_instructions?: string;
  maneuver?: string;
  distance?: { value?: number };
  duration?: { value?: number };
  end_location?: { lat: number; lng: number };
}

interface GoogleDirectionsResponseRaw {
  status: string;
  error_message?: string;
  routes?: Array<{
    legs?: Array<{
      distance?: { value?: number };
      duration?: { value?: number };
      end_address?: string;
      end_location?: { lat: number; lng: number };
      steps?: GoogleDirectionsStepRaw[];
    }>;
  }>;
}

function buildFallbackStepsForPreset(
  preset: HanoiDestinationPreset,
  origin: GeoPoint
): RouteStep[] {
  switch (preset.id) {
    case 'hoan-kiem':
      return [
        {
          maneuver: 'DEPART',
          instruction: 'Đi thẳng theo phố Bạch Mai hướng về Phố Huế',
          streetName: 'Phố Bạch Mai',
          distanceM: 1200,
          durationMin: 4,
          endLocation: { lat: 21.0075, lng: 105.8512 },
          inLezZone: false,
        },
        {
          maneuver: 'TURN_RIGHT',
          instruction: 'Tiếp tục đi vào Phố Huế tiến vào Vùng phát thải thấp (LEZ)',
          streetName: 'Phố Huế',
          distanceM: 1850,
          durationMin: 5,
          endLocation: { lat: 21.0222, lng: 105.8524 },
          inLezZone: true,
        },
        {
          maneuver: 'TURN_LEFT',
          instruction: 'Rẽ trái vào Hàng Bài hướng tới Hồ Hoàn Kiếm',
          streetName: 'Phố Hàng Bài',
          distanceM: 650,
          durationMin: 2,
          endLocation: { lat: 21.0254, lng: 105.8531 },
          inLezZone: true,
        },
        {
          maneuver: 'ARRIVE',
          instruction: 'Tới Hồ Hoàn Kiếm (Khu vực LEZ Xanh - Xe điện được phép lưu thông)',
          streetName: 'Phố Đinh Tiên Hoàng',
          distanceM: 320,
          durationMin: 1,
          endLocation: preset.coordinates,
          inLezZone: true,
        },
      ];
    case 'cua-nam':
      return [
        {
          maneuver: 'DEPART',
          instruction: 'Rẽ trái ra Đại Cồ Việt hướng Lê Duẩn',
          streetName: 'Đại Cồ Việt',
          distanceM: 1350,
          durationMin: 4,
          endLocation: { lat: 21.0085, lng: 105.8425 },
          inLezZone: false,
        },
        {
          maneuver: 'TURN_RIGHT',
          instruction: 'Rẽ phải vào Lê Duẩn hướng Ga Hà Nội',
          streetName: 'Đường Lê Duẩn',
          distanceM: 1750,
          durationMin: 5,
          endLocation: { lat: 21.0241, lng: 105.8418 },
          inLezZone: true,
        },
        {
          maneuver: 'ROUNDABOUT',
          instruction: 'Qua vòng xuyến Cửa Nam (LEZ Hoàn Kiếm)',
          streetName: 'Phố Cửa Nam',
          distanceM: 480,
          durationMin: 2,
          endLocation: preset.coordinates,
          inLezZone: true,
        },
      ];
    case 'bach-khoa':
      return [
        {
          maneuver: 'DEPART',
          instruction: 'Đi theo Bạch Mai tới ngã tư Phố Huế - Đại Cồ Việt',
          streetName: 'Phố Bạch Mai',
          distanceM: 950,
          durationMin: 3,
          endLocation: { lat: 21.0061, lng: 105.8507 },
          inLezZone: false,
        },
        {
          maneuver: 'TURN_LEFT',
          instruction: 'Rẽ trái vào Đại Cồ Việt hướng Cổng Parabol',
          streetName: 'Đại Cồ Việt',
          distanceM: 720,
          durationMin: 2,
          endLocation: { lat: 21.0067, lng: 105.8452 },
          inLezZone: false,
        },
        {
          maneuver: 'ARRIVE',
          instruction: 'Đến cổng ĐH Bách Khoa Hà Nội (Số 1 Đại Cồ Việt)',
          streetName: 'Trần Đại Nghĩa',
          distanceM: 180,
          durationMin: 1,
          endLocation: preset.coordinates,
          inLezZone: false,
        },
      ];
    case 'vinaconex-bach-mai':
      return [
        {
          maneuver: 'DEPART',
          instruction: 'Đi thẳng hướng Nam theo Phố Bạch Mai',
          streetName: 'Phố Bạch Mai',
          distanceM: 650,
          durationMin: 2,
          endLocation: { lat: 21.0012, lng: 105.8506 },
          inLezZone: false,
        },
        {
          maneuver: 'ARRIVE',
          instruction: 'Tới Tòa nhà Vinaconex 459C Bạch Mai (Trung tâm AVES)',
          streetName: '459C Bạch Mai',
          distanceM: 210,
          durationMin: 1,
          endLocation: preset.coordinates,
          inLezZone: false,
        },
      ];
    case 'swap-trang-tien':
    default: {
      const distKm = Math.max(0.8, haversineKm(origin, preset.coordinates));
      const totalM = Math.round(distKm * 1000);
      const midPoint: GeoPoint = {
        lat: (origin.lat + preset.coordinates.lat) / 2,
        lng: (origin.lng + preset.coordinates.lng) / 2,
      };
      return [
        {
          maneuver: 'DEPART',
          instruction: `Khởi hành hướng tới ${preset.name}`,
          streetName: 'Phố Huế',
          distanceM: Math.round(totalM * 0.55),
          durationMin: Math.max(2, Math.round(distKm * 1.4)),
          endLocation: midPoint,
          inLezZone: isPointInHanoiLez(midPoint),
        },
        {
          maneuver: 'TURN_RIGHT',
          instruction: 'Rẽ phải vào Phố Tràng Tiền (Vùng LEZ Hoàn Kiếm)',
          streetName: 'Phố Tràng Tiền',
          distanceM: Math.round(totalM * 0.35),
          durationMin: Math.max(1, Math.round(distKm * 0.8)),
          endLocation: preset.coordinates,
          inLezZone: isPointInHanoiLez(preset.coordinates),
        },
        {
          maneuver: 'ARRIVE',
          instruction: `Đã tới ${preset.name}`,
          streetName: preset.address,
          distanceM: Math.max(80, Math.round(totalM * 0.1)),
          durationMin: 1,
          endLocation: preset.coordinates,
          inLezZone: isPointInHanoiLez(preset.coordinates),
        },
      ];
    }
  }
}

function resolveDestinationPreset(
  destination: HanoiDestinationPreset | string
): HanoiDestinationPreset {
  if (typeof destination !== 'string') {
    return destination;
  }

  const query = destination.trim().toLowerCase();
  const matched = HANOI_DESTINATION_PRESETS.find(
    (preset) =>
      preset.name.toLowerCase().includes(query) ||
      preset.address.toLowerCase().includes(query) ||
      preset.id.includes(query)
  );
  if (matched) {
    return matched;
  }

  const looksLez =
    query.includes('hoàn kiếm') ||
    query.includes('hoan kiem') ||
    query.includes('cửa nam') ||
    query.includes('cua nam') ||
    query.includes('tràng tiền') ||
    query.includes('trang tien');

  const coords: GeoPoint = looksLez
    ? { lat: 21.0278, lng: 105.8521 }
    : { lat: 21.0082, lng: 105.8445 };

  return {
    id: 'custom',
    name: destination.trim() || 'Hồ Hoàn Kiếm, Hà Nội',
    address: `${destination.trim() || 'Trung tâm'}, Hà Nội`,
    coordinates: coords,
    inLezZone: isPointInHanoiLez(coords),
    category: looksLez ? 'LEZ_CORE' : 'LANDMARK',
  };
}

export class VoltOsMapAdapter implements MapProviderAdapter {
  private readonly googleApiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    googleApiKey: string = process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '',
    fetchImpl: typeof fetch = globalThis.fetch
  ) {
    this.googleApiKey = googleApiKey.trim();
    this.fetchImpl = fetchImpl;
  }

  getProviderMode(): NavigationProvider {
    return this.googleApiKey.length > 0 ? 'GOOGLE_MAPS' : 'VN_FALLBACK';
  }

  getDestinationPresets(): readonly HanoiDestinationPreset[] {
    return HANOI_DESTINATION_PRESETS;
  }

  getSwapStations(referencePoint: GeoPoint = DEFAULT_HANOI_ORIGIN): Array<SwapStation & { distanceKm: number }> {
    return AVES_SWAP_STATIONS.map((station) => ({
      ...station,
      distanceKm: Math.max(0.1, Number(haversineKm(referencePoint, station.coordinates).toFixed(1))),
    })).sort((a, b) => a.distanceKm - b.distanceKm);
  }

  async computeRoute(
    origin: GeoPoint,
    destination: HanoiDestinationPreset | string
  ): Promise<ComputedRoute> {
    const resolved = resolveDestinationPreset(destination);

    if (this.googleApiKey.length > 0) {
      try {
        return await this.computeGoogleDirectionsRoute(origin, resolved, destination);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'Google Maps Directions unavailable';
        return this.computeHanoiFallbackRoute(origin, resolved, reason);
      }
    }

    return this.computeHanoiFallbackRoute(origin, resolved);
  }

  private async computeGoogleDirectionsRoute(
    origin: GeoPoint,
    resolved: HanoiDestinationPreset,
    rawDestination: HanoiDestinationPreset | string
  ): Promise<ComputedRoute> {
    const originParam = `${origin.lat},${origin.lng}`;
    const destParam =
      typeof rawDestination === 'string'
        ? encodeURIComponent(rawDestination.trim())
        : `${resolved.coordinates.lat},${resolved.coordinates.lng}`;

    const url =
      `https://maps.googleapis.com/maps/api/directions/json` +
      `?origin=${encodeURIComponent(originParam)}` +
      `&destination=${destParam}` +
      `&mode=driving&language=vi` +
      `&key=${encodeURIComponent(this.googleApiKey)}`;

    const response = await this.fetchImpl(url, { method: 'GET' });
    if (!response.ok) {
      throw new Error(`Google Directions HTTP ${response.status}`);
    }

    const data = (await response.json()) as GoogleDirectionsResponseRaw;
    if (data.status !== 'OK' || !data.routes?.length || !data.routes[0].legs?.length) {
      throw new Error(`Google Directions status=${data.status}`);
    }

    const leg = data.routes[0].legs[0];
    const destCoords: GeoPoint = leg.end_location ?? resolved.coordinates;
    const rawSteps = leg.steps ?? [];

    const steps: RouteStep[] = rawSteps.map((step, idx) => {
      const endLoc: GeoPoint = step.end_location ?? destCoords;
      const cleaned = stripHtmlInstructions(step.html_instructions ?? 'Tiếp tục đi thẳng');
      const isLast = idx === rawSteps.length - 1;
      return {
        maneuver: isLast ? 'ARRIVE' : mapGoogleManeuver(step.maneuver),
        instruction: cleaned,
        streetName: cleaned.slice(0, 48),
        distanceM: Math.max(20, Math.round(step.distance?.value ?? 150)),
        durationMin: Math.max(1, Math.round((step.duration?.value ?? 60) / 60)),
        endLocation: endLoc,
        inLezZone: isPointInHanoiLez(endLoc),
      };
    });

    if (steps.length === 0) {
      throw new Error('Google Directions returned zero route steps');
    }

    const totalDistanceKm = Number(((leg.distance?.value ?? 3200) / 1000).toFixed(1));
    const totalEtaMin = Math.max(1, Math.round((leg.duration?.value ?? 600) / 60));
    const anyLez = steps.some((s) => s.inLezZone) || isPointInHanoiLez(destCoords);
    const nearest = findNearestSwapStation(destCoords);

    return {
      provider: 'GOOGLE_MAPS',
      origin,
      destinationName: typeof rawDestination === 'string' ? rawDestination : resolved.name,
      destinationCoords: destCoords,
      totalDistanceKm,
      totalEtaMin,
      inLezZone: anyLez,
      nearestStation: nearest.formattedLabel,
      steps,
    };
  }

  private computeHanoiFallbackRoute(
    origin: GeoPoint,
    preset: HanoiDestinationPreset,
    fallbackReason?: string
  ): ComputedRoute {
    const steps = buildFallbackStepsForPreset(preset, origin);
    const totalM = steps.reduce((acc, s) => acc + s.distanceM, 0);
    const totalEtaMin = Math.max(1, steps.reduce((acc, s) => acc + s.durationMin, 0));
    const inLezZone = steps.some((s) => s.inLezZone) || isPointInHanoiLez(preset.coordinates);
    const nearest = findNearestSwapStation(preset.coordinates);

    return {
      provider: 'VN_FALLBACK',
      fallbackReason,
      origin,
      destinationName: preset.name,
      destinationCoords: preset.coordinates,
      totalDistanceKm: Number((totalM / 1000).toFixed(1)),
      totalEtaMin,
      inLezZone,
      nearestStation: nearest.formattedLabel,
      steps,
    };
  }

  buildTbtPayload(
    vehicleId: string,
    route: ComputedRoute,
    stepIndex: number,
    active = true
  ): NavigationTbtRequest {
    const clampedIdx = Math.max(0, Math.min(stepIndex, route.steps.length - 1));
    const currentStep = route.steps[clampedIdx];
    const remainingSteps = route.steps.slice(clampedIdx);

    const remainingM = remainingSteps.reduce((acc, s) => acc + s.distanceM, 0);
    const etaMin = active
      ? Math.max(1, remainingSteps.reduce((acc, s) => acc + s.durationMin, 0))
      : 0;

    return {
      vehicle_id: vehicleId,
      active,
      destination: route.destinationName,
      maneuver: active ? currentStep.maneuver : 'ARRIVE',
      distance_m: active ? currentStep.distanceM : 0,
      street_name: currentStep.streetName,
      eta_min: etaMin,
      remaining_km: active ? Number((remainingM / 1000).toFixed(1)) : 0,
      in_lez_zone: currentStep.inLezZone || route.inLezZone,
      nearest_station: route.nearestStation,
      provider: route.provider,
    };
  }
}

export function createMapProviderAdapter(
  googleApiKey?: string,
  fetchImpl?: typeof fetch
): MapProviderAdapter {
  return new VoltOsMapAdapter(googleApiKey, fetchImpl);
}
