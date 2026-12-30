/**
 * TC-APP-04: e-Warranty expiry calculation, ODO maintenance milestones (1,000 / 5,000 / 10,000 / 15,000 km),
 * claim validation, and REST submission.
 */

import { describe, expect, it, vi } from 'vitest';
import { VoltOsApiClient } from '../apiClient';
import {
  buildMaintenanceMilestones,
  calculateRemainingWarrantyDays,
  getNextMaintenanceMilestone,
  getWarrantyStatus,
  validateWarrantyClaim,
} from '../warrantyService';

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('TC-APP-04: e-Warranty & ODO Maintenance Milestones', () => {
  it('calculates exact remaining warranty days and expiry status deterministically', () => {
    const ref = new Date('2027-01-01T12:00:00Z');

    expect(calculateRemainingWarrantyDays('2027-01-31', ref)).toBe(30);
    expect(getWarrantyStatus('2027-01-31', ref)).toBe('EXPIRING_SOON');

    expect(calculateRemainingWarrantyDays('2028-01-01', ref)).toBe(365);
    expect(getWarrantyStatus('2028-01-01', ref)).toBe('ACTIVE');

    expect(calculateRemainingWarrantyDays('2026-12-31', ref)).toBe(0);
    expect(getWarrantyStatus('2026-12-31', ref)).toBe('EXPIRED');

    expect(calculateRemainingWarrantyDays('not-a-date', ref)).toBe(0);
  });

  it('computes 1,000 / 5,000 / 10,000 / 15,000 km ODO maintenance milestones accurately', () => {
    // Near first milestone (900 km -> DUE_SOON within 300 km)
    const at900 = buildMaintenanceMilestones(900);
    expect(at900.map((m) => m.km)).toEqual([1000, 5000, 10000, 15000]);
    expect(at900[0].status).toBe('DUE_SOON');
    expect(at900[0].kmRemaining).toBe(100);
    expect(getNextMaintenanceMilestone(900)?.km).toBe(1000);

    // 1,248.6 km with 1,000 km service completed -> next milestone is 5,000 km
    const existing = [
      { km: 1000, title: 'First Break-In', completed: true, completed_at: '2026-10-18' },
    ];
    const at1248 = buildMaintenanceMilestones(1248.6, existing);
    expect(at1248[0].status).toBe('COMPLETED');
    expect(at1248[1].km).toBe(5000);
    expect(at1248[1].status).toBe('UPCOMING');
    expect(at1248[1].kmRemaining).toBe(3751.4);
    expect(getNextMaintenanceMilestone(1248.6, existing)?.km).toBe(5000);

    // Past 5,000 km without completion -> OVERDUE
    const at5120 = buildMaintenanceMilestones(5120, existing);
    expect(at5120[1].status).toBe('OVERDUE');
    expect(at5120[1].kmRemaining).toBe(0);
  });

  it('validates warranty and roadside rescue claim descriptions cleanly', () => {
    expect(validateWarrantyClaim('BATTERY', 'short').valid).toBe(false);
    expect(validateWarrantyClaim('ROADSIDE_RESCUE', '   ').valid).toBe(false);
    expect(
      validateWarrantyClaim(
        'ROADSIDE_RESCUE',
        'BMS_OVERHEAT alert near 459C Bach Mai, need rescue van.'
      ).valid
    ).toBe(true);
  });

  it('fetches e-Warranty and submits warranty claim via authenticated REST endpoints', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        mockJsonResponse({
          token: 'token-warr-0001',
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
          frame_no: 'AVES-FR-2027-0001',
          motor_no: 'AVES-MT4K-0001',
          battery_serial: 'LFP60V-VN27-0001',
          vehicle_warranty_until: '2029-06-30',
          battery_warranty_until: '2030-06-30',
          odo_km: 1248.6,
          maintenance_milestones: [
            { km: 1000, title: '1000 km Check', completed: true },
            { km: 5000, title: '5000 km Check', completed: false },
          ],
          service_history: [],
          claims: [],
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          {
            claim_id: 'CLM-2027-001',
            status: 'SUBMITTED',
            created_at: '2026-12-30T05:00:00Z',
          },
          201
        )
      );

    const client = new VoltOsApiClient({ fetchImpl: fetchMock });
    await client.login('AVES-VN-2027-0001', '202701');

    const warranty = await client.getWarranty();
    expect(warranty.vin).toBe('RLVAV2027HN000001');
    expect(warranty.battery_serial).toBe('LFP60V-VN27-0001');

    const claimRes = await client.submitWarrantyClaim(
      'ROADSIDE_RESCUE',
      'Battery temperature warning near Hoan Kiem.'
    );
    expect(claimRes.claim_id).toBe('CLM-2027-001');
    expect(claimRes.status).toBe('SUBMITTED');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'http://localhost:8080/api/v1/warranty/claim',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer token-warr-0001',
        }),
      })
    );
  });
});
