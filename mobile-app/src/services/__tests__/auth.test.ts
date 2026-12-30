/**
 * TC-APP-02: Vehicle-ID + PIN Login flow, validation, brute-force lockout,
 * cross-vehicle scope isolation, offline demo fallback & logout.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  VoltOsApiClient,
  validatePin,
  validateVehicleId,
} from '../apiClient';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TC-APP-02: Vehicle-ID + PIN Authentication & Session Scoping', () => {
  it('validates Vehicle ID and PIN formats strictly', () => {
    expect(validateVehicleId('AVES-VN-2027-0001').valid).toBe(true);
    expect(validateVehicleId('aves-vn-2027-0002').valid).toBe(true);
    expect(validateVehicleId('').valid).toBe(false);
    expect(validateVehicleId('INVALID-ID').valid).toBe(false);

    expect(validatePin('202701').valid).toBe(true);
    expect(validatePin('').valid).toBe(false);
    expect(validatePin('12').valid).toBe(false);
    expect(validatePin('abc123').valid).toBe(false);
  });

  it('authenticates AVES-VN-2027-0001 via POST /api/v1/auth/login, persists Bearer session, and logs out', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'hmac-token-0001',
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
          vehicle_id: 'AVES-VN-2027-0001',
          vin: 'RLVAV2027HN000001',
          model_name: 'AVES Nova S1',
          vehicle_class: 'ELECTRIC_MOPED',
          owner_name: 'Nguyễn Minh Anh',
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ status: 'LOGGED_OUT' }));

    const client = new VoltOsApiClient({
      baseUrl: 'http://localhost:8080',
      fetchImpl: fetchMock,
    });

    const session = await client.login('AVES-VN-2027-0001', '202701');
    expect(session.vehicle_id).toBe('AVES-VN-2027-0001');
    expect(session.token).toBe('hmac-token-0001');
    expect(session.offline_mode).toBe(false);
    expect(client.getSession()?.vehicle_id).toBe('AVES-VN-2027-0001');

    const me = await client.getMe();
    expect(me.owner_name).toBe('Nguyễn Minh Anh');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://localhost:8080/api/v1/auth/me',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer hmac-token-0001',
        }),
      })
    );

    const logoutRes = await client.logout();
    expect(logoutRes.status).toBe('LOGGED_OUT');
    expect(client.getSession()).toBeNull();
  });

  it('rejects malformed Vehicle ID before hitting network', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = new VoltOsApiClient({ fetchImpl: fetchMock });

    await expect(client.login('BAD-VEHICLE', '202701')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_VEHICLE_ID',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('surfaces 401 attempts_remaining and 429 ACCOUNT_LOCKED retry_after_sec cleanly', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({ error: 'INVALID_CREDENTIALS', attempts_remaining: 3 }, 401)
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ error: 'ACCOUNT_LOCKED', retry_after_sec: 30 }, 429)
      );

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });

    await expect(client.login('AVES-VN-2027-0001', '999999')).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      attemptsRemaining: 3,
    });

    await expect(client.login('AVES-VN-2027-0001', '999999')).rejects.toMatchObject({
      status: 429,
      code: 'ACCOUNT_LOCKED',
      retryAfterSec: 30,
    });
  });

  it('falls back to offline demo login when backend is unreachable and enforces 5-attempt lockout', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = new VoltOsApiClient({ fetchImpl: fetchMock });

    // 4 invalid attempts -> 401 with decreasing remaining count
    for (let i = 1; i <= 4; i += 1) {
      await expect(
        client.login('AVES-VN-2027-0002', '000000', { allowOfflineFallback: true })
      ).rejects.toMatchObject({
        status: 401,
        code: 'INVALID_CREDENTIALS',
        attemptsRemaining: 5 - i,
      });
    }

    // 5th consecutive failed attempt -> 429 lockout
    await expect(
      client.login('AVES-VN-2027-0002', '000000', { allowOfflineFallback: true })
    ).rejects.toMatchObject({
      status: 429,
      code: 'ACCOUNT_LOCKED',
      retryAfterSec: 30,
    });

    // Meanwhile vehicle 0001 can still authenticate cleanly in offline demo mode
    const session = await client.login('AVES-VN-2027-0001', '202701', {
      allowOfflineFallback: true,
    });
    expect(session.offline_mode).toBe(true);
    expect(session.vehicle_id).toBe('AVES-VN-2027-0001');
    expect(client.isOfflineDemoMode()).toBe(true);
  });

  it('enforces Vehicle-ID scoping (403 VEHICLE_SCOPE_MISMATCH on cross-vehicle access)', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'hmac-token-0001',
          vehicle_id: 'AVES-VN-2027-0001',
          vin: 'RLVAV2027HN000001',
          model_name: 'AVES Nova S1',
          vehicle_class: 'ELECTRIC_MOPED',
          owner_name: 'Nguyễn Minh Anh',
          expires_at: '2027-01-01T00:00:00Z',
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ error: 'VEHICLE_SCOPE_MISMATCH' }, 403)
      );

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });
    await client.login('AVES-VN-2027-0001', '202701');

    await expect(
      client.sendVehicleCommand('LOCK', undefined, 'AVES-VN-2027-0002')
    ).rejects.toBeInstanceOf(ApiError);

    // Offline mode also strictly rejects cross-vehicle commands
    const offlineClient = new VoltOsApiClient();
    await offlineClient.login('AVES-VN-2027-0001', '202701', { forceOffline: true });
    await expect(
      offlineClient.sendVehicleCommand('LOCK', undefined, 'AVES-VN-2027-0002')
    ).rejects.toMatchObject({
      status: 403,
      code: 'VEHICLE_SCOPE_MISMATCH',
    });
  });
});
