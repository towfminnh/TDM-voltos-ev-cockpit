/**
 * TC-APP-05: PDPL 2025 Privacy controls, Smart Key / Legal Vehicle Commands,
 * TBT Cockpit Streaming, and Authenticated /ws/mobile WebSocket handling.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  MobileTelemetrySocket,
  VoltOsApiClient,
  buildMobileWebSocketUrl,
  createDemoTelemetrySnapshot,
  type SocketConnectionState,
  type WebSocketLike,
} from '../apiClient';
import type { MobileAlertEvent, TelemetrySnapshot } from '../../types/voltos';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TC-APP-05: PDPL 2025 Privacy, Vehicle Commands & Mobile WebSocket', () => {
  it('syncs PDPL 2025 privacy preferences scoped to authenticated vehicle_id with offline_ai_only=true', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'token-priv-0001',
          vehicle_id: 'AVES-VN-2027-0001',
          vin: 'RLVAV2027HN000001',
          model_name: 'AVES Nova S1',
          vehicle_class: 'ELECTRIC_MOPED',
          owner_name: 'Nguyễn Minh Anh',
          expires_at: '2027-01-01T00:00:00Z',
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          gps_history_enabled: false,
          cloud_telemetry_enabled: false,
          diagnostic_sharing_enabled: false,
          offline_ai_only: true,
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          gps_history_enabled: true,
          cloud_telemetry_enabled: false,
          diagnostic_sharing_enabled: true,
          offline_ai_only: true,
        })
      );

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });
    await client.login('AVES-VN-2027-0001', '202701');

    const initial = await client.getPrivacy();
    expect(initial.gps_history_enabled).toBe(false);
    expect(initial.offline_ai_only).toBe(true);

    const updated = await client.updatePrivacy({
      gps_history_enabled: true,
      cloud_telemetry_enabled: false,
      diagnostic_sharing_enabled: true,
    });
    expect(updated.gps_history_enabled).toBe(true);
    expect(updated.diagnostic_sharing_enabled).toBe(true);
    expect(updated.offline_ai_only).toBe(true);

    const putInit = fetchMock.mock.calls[2][1];
    const putBody = JSON.parse(String(putInit?.body)) as Record<string, unknown>;
    expect(putBody.vehicle_id).toBe('AVES-VN-2027-0001');
    expect(putBody.offline_ai_only).toBe(true);
  });

  it('executes LOCK/UNLOCK commands and surfaces 409 (moving) & 403 LEGAL_LIMIT_VIOLATION errors', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'token-cmd-0001',
          vehicle_id: 'AVES-VN-2027-0001',
          vin: 'RLVAV2027HN000001',
          model_name: 'AVES Nova S1',
          vehicle_class: 'ELECTRIC_MOPED',
          owner_name: 'Nguyễn Minh Anh',
          expires_at: '2027-01-01T00:00:00Z',
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ status: 'APPLIED', locked: true }))
      .mockResolvedValueOnce(
        mockJsonResponse({ error: 'VEHICLE_MOVING', message: 'Cannot lock while speed > 0' }, 409)
      )
      .mockResolvedValueOnce(mockJsonResponse({ error: 'LEGAL_LIMIT_VIOLATION' }, 403));

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });
    await client.login('AVES-VN-2027-0001', '202701');

    const locked = await client.sendVehicleCommand('LOCK');
    expect(locked.status).toBe('APPLIED');
    expect(locked.locked).toBe(true);

    await expect(client.sendVehicleCommand('LOCK')).rejects.toMatchObject({
      status: 409,
      code: 'VEHICLE_MOVING',
    });

    await expect(
      client.sendVehicleCommand('OVERRIDE_SPEED_LIMIT', 70)
    ).rejects.toMatchObject({
      status: 403,
      code: 'LEGAL_LIMIT_VIOLATION',
    });
  });

  it('pushes Turn-by-Turn packets to POST /api/v1/navigation/tbt with Bearer authentication', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'token-nav-0001',
          vehicle_id: 'AVES-VN-2027-0001',
          vin: 'RLVAV2027HN000001',
          model_name: 'AVES Nova S1',
          vehicle_class: 'ELECTRIC_MOPED',
          owner_name: 'Nguyễn Minh Anh',
          expires_at: '2027-01-01T00:00:00Z',
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ status: 'UPDATED', active: true }));

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });
    await client.login('AVES-VN-2027-0001', '202701');

    const res = await client.pushNavigationTbt({
      vehicle_id: 'AVES-VN-2027-0001',
      active: true,
      destination: 'Hồ Hoàn Kiếm, Hà Nội',
      maneuver: 'TURN_RIGHT',
      distance_m: 180,
      street_name: 'Phố Huế',
      eta_min: 12,
      remaining_km: 4.2,
      in_lez_zone: true,
      nearest_station: 'AVES Swap Station - Tràng Tiền (0.4 km)',
      provider: 'GOOGLE_MAPS',
    });

    expect(res.status).toBe('UPDATED');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://localhost:8080/api/v1/navigation/tbt',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer token-nav-0001',
        }),
      })
    );
  });

  it('connects MobileTelemetrySocket with scoped token, handles TelemetrySnapshot, ALERT, and 4401 close', () => {
    expect(buildMobileWebSocketUrl('http://localhost:8080', 'tok/123')).toBe(
      'ws://localhost:8080/ws/mobile?token=tok%2F123'
    );
    expect(buildMobileWebSocketUrl('https://cockpit.aves.vn/', 'abc')).toBe(
      'wss://cockpit.aves.vn/ws/mobile?token=abc'
    );

    const client = new VoltOsApiClient({ baseUrl: 'http://localhost:8080' });
    const session = {
      token: 'ws-token-0001',
      vehicle_id: 'AVES-VN-2027-0001',
      vin: 'RLVAV2027HN000001',
      model_name: 'AVES Nova S1',
      vehicle_class: 'ELECTRIC_MOPED' as const,
      owner_name: 'Nguyễn Minh Anh',
      expires_at: '2027-01-01T00:00:00Z',
      offline_mode: false,
    };
    client.setSession(session);

    let fakeSocket: WebSocketLike | null = null;
    let connectedUrl = '';
    const snapshots: TelemetrySnapshot[] = [];
    const alerts: MobileAlertEvent[] = [];
    const statuses: SocketConnectionState[] = [];

    const mobileSocket = new MobileTelemetrySocket(
      client,
      {
        onSnapshot: (s) => snapshots.push(s),
        onAlert: (a) => alerts.push(a),
        onStatusChange: (st) => statuses.push(st),
      },
      (url) => {
        connectedUrl = url;
        fakeSocket = {
          readyState: 1,
          onopen: null,
          onmessage: null,
          onerror: null,
          onclose: null,
          close: vi.fn(),
        };
        return fakeSocket;
      }
    );

    mobileSocket.connect();
    expect(connectedUrl).toBe('ws://localhost:8080/ws/mobile?token=ws-token-0001');
    expect(statuses).toContain('CONNECTING');

    fakeSocket!.onopen?.({});
    expect(statuses[statuses.length - 1]).toBe('LIVE');

    // Emit canonical TelemetrySnapshot
    const snap = createDemoTelemetrySnapshot(session);
    fakeSocket!.onmessage?.({ data: JSON.stringify(snap) });
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].vehicle_id).toBe('AVES-VN-2027-0001');

    // Emit Critical BMS Alert event
    fakeSocket!.onmessage?.({
      data: JSON.stringify({
        type: 'ALERT',
        severity: 'CRITICAL',
        code: 'BMS_OVERHEAT',
      }),
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].code).toBe('BMS_OVERHEAT');

    // Simulate 4401 Unauthorized close
    fakeSocket!.onclose?.({ code: 4401 });
    expect(statuses[statuses.length - 1]).toBe('AUTH_REJECTED');

    mobileSocket.disconnect();
  });
});
