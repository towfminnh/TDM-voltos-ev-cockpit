/**
 * TC-APP-03: MapProviderAdapter (Google Maps Directions API + Hanoi LEZ / AVES Swap Station fallback)
 */

import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_HANOI_ORIGIN,
  HANOI_DESTINATION_PRESETS,
  createMapProviderAdapter,
  findNearestSwapStation,
  isPointInHanoiLez,
  mapGoogleManeuver,
  stripHtmlInstructions,
} from '../mapAdapter';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TC-APP-03: MapProviderAdapter (Google Maps + VN Hanoi Fallback)', () => {
  it('uses VN_FALLBACK when EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is absent and computes Hanoi LEZ routes', async () => {
    const adapter = createMapProviderAdapter('');
    expect(adapter.getProviderMode()).toBe('VN_FALLBACK');

    const hoanKiem = HANOI_DESTINATION_PRESETS.find((p) => p.id === 'hoan-kiem')!;
    const route = await adapter.computeRoute(DEFAULT_HANOI_ORIGIN, hoanKiem);

    expect(route.provider).toBe('VN_FALLBACK');
    expect(route.destinationName).toBe('Hồ Hoàn Kiếm, Hà Nội');
    expect(route.inLezZone).toBe(true);
    expect(route.steps.length).toBeGreaterThanOrEqual(3);
    expect(route.nearestStation).toContain('AVES Swap Station');

    const tbt = adapter.buildTbtPayload('AVES-VN-2027-0001', route, 1, true);
    expect(tbt).toMatchObject({
      vehicle_id: 'AVES-VN-2027-0001',
      active: true,
      provider: 'VN_FALLBACK',
      destination: 'Hồ Hoàn Kiếm, Hà Nội',
      maneuver: 'TURN_RIGHT',
      street_name: 'Phố Huế',
      in_lez_zone: true,
    });
    expect(tbt.distance_m).toBeGreaterThan(0);
    expect(tbt.eta_min).toBeGreaterThan(0);

    const stoppedTbt = adapter.buildTbtPayload('AVES-VN-2027-0001', route, 1, false);
    expect(stoppedTbt.active).toBe(false);
    expect(stoppedTbt.eta_min).toBe(0);
    expect(stoppedTbt.remaining_km).toBe(0);
  });

  it('calls Google Maps Directions API when API key is present and normalizes TBT steps', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      mockJsonResponse({
        status: 'OK',
        routes: [
          {
            legs: [
              {
                distance: { value: 4200 },
                duration: { value: 720 },
                end_location: { lat: 21.0285, lng: 105.8542 },
                steps: [
                  {
                    html_instructions: 'Rẽ phải vào <b>Phố Huế</b>',
                    maneuver: 'turn-right',
                    distance: { value: 180 },
                    duration: { value: 180 },
                    end_location: { lat: 21.024, lng: 105.852 },
                  },
                  {
                    html_instructions: 'Đi thẳng tới <b>Hồ Hoàn Kiếm</b>',
                    maneuver: 'straight',
                    distance: { value: 300 },
                    duration: { value: 120 },
                    end_location: { lat: 21.0285, lng: 105.8542 },
                  },
                ],
              },
            ],
          },
        ],
      })
    );

    const adapter = createMapProviderAdapter('AIzaTestKey123', fetchMock);
    expect(adapter.getProviderMode()).toBe('GOOGLE_MAPS');

    const hoanKiem = HANOI_DESTINATION_PRESETS.find((p) => p.id === 'hoan-kiem')!;
    const route = await adapter.computeRoute(DEFAULT_HANOI_ORIGIN, hoanKiem);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('https://maps.googleapis.com/maps/api/directions/json');
    expect(calledUrl).toContain('key=AIzaTestKey123');

    expect(route.provider).toBe('GOOGLE_MAPS');
    expect(route.totalDistanceKm).toBe(4.2);
    expect(route.totalEtaMin).toBe(12);
    expect(route.inLezZone).toBe(true);
    expect(route.steps[0].maneuver).toBe('TURN_RIGHT');
    expect(route.steps[0].instruction).toBe('Rẽ phải vào Phố Huế');

    const payload = adapter.buildTbtPayload('AVES-VN-2027-0001', route, 0, true);
    expect(payload.provider).toBe('GOOGLE_MAPS');
    expect(payload.maneuver).toBe('TURN_RIGHT');
    expect(payload.in_lez_zone).toBe(true);
  });

  it('gracefully falls back to Hanoi route simulator if Google Maps API errors', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      mockJsonResponse({ status: 'REQUEST_DENIED', error_message: 'Invalid API key' })
    );

    const adapter = createMapProviderAdapter('BAD_KEY', fetchMock);
    const cuaNam = HANOI_DESTINATION_PRESETS.find((p) => p.id === 'cua-nam')!;
    const route = await adapter.computeRoute(DEFAULT_HANOI_ORIGIN, cuaNam);

    expect(route.provider).toBe('VN_FALLBACK');
    expect(route.fallbackReason).toContain('REQUEST_DENIED');
    expect(route.inLezZone).toBe(true);
    expect(route.steps.length).toBeGreaterThan(0);
  });

  it('accurately detects Hanoi LEZ geofence and ranks nearest AVES Swap Stations', () => {
    // Hoàn Kiếm & Cửa Nam are inside LEZ
    expect(isPointInHanoiLez({ lat: 21.0285, lng: 105.8542 })).toBe(true);
    expect(isPointInHanoiLez({ lat: 21.0289, lng: 105.8428 })).toBe(true);

    // ĐH Bách Khoa & Vinaconex 459C Bạch Mai are outside LEZ
    expect(isPointInHanoiLez({ lat: 21.0054, lng: 105.8431 })).toBe(false);
    expect(isPointInHanoiLez({ lat: 20.9964, lng: 105.8505 })).toBe(false);

    const nearestToHoanKiem = findNearestSwapStation({ lat: 21.0285, lng: 105.8542 });
    expect(nearestToHoanKiem.station.id).toBe('aves-trang-tien');
    expect(nearestToHoanKiem.distanceKm).toBeLessThan(1.0);

    expect(stripHtmlInstructions('Rẽ trái <b>Phố Huế</b><div style="font-size:0.9em">LEZ</div>')).toBe(
      'Rẽ trái Phố Huế — LEZ'
    );
    expect(mapGoogleManeuver('turn-left')).toBe('TURN_LEFT');
    expect(mapGoogleManeuver('roundabout-right')).toBe('ROUNDABOUT');
    expect(mapGoogleManeuver('uturn-left')).toBe('UTURN');
  });
});
