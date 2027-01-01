import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { FinancialReportService } from './financial-report.service.js';

const id = '10000000-0000-4000-8000-000000000001';

function reportWithRows(...results: unknown[][]) {
  const query = vi.fn();
  for (const rows of results) query.mockResolvedValueOnce(rows);
  const transaction = vi.fn(async (_isolation: string, run: (manager: { query: typeof query }) => Promise<unknown>) =>
    run({ query }));
  const service = new FinancialReportService({ transaction } as unknown as DataSource);
  return { service, query, transaction };
}

describe('FinancialReportService', () => {
  it('reports payment and fiscal differences using exact integer amounts', async () => {
    const { service, transaction } = reportWithRows(
      [{ id, currency: 'UZS', grand_total_amount: '9007199254740993' }],
      [{ id: 'payment', result_category: 'normal', amount: '9007199254740993',
        allocated: '9007199254740992', refunded: '9007199254740994', fiscal_decision: 'issue',
        receipt_status: 'issued', receipt_amount: '9007199254740992', corrections: '9007199254740993' }],
    );
    const report = await service.parent(id);
    expect(transaction).toHaveBeenCalledWith('REPEATABLE READ', expect.any(Function));
    expect(report.payments[0]?.differences).toEqual([
      'allocation_mismatch', 'refund_exceeds_capture', 'fiscal_receipt_mismatch', 'fiscal_correction_exceeds_receipt',
    ]);
  });

  it('separates held and reserved funds and offsets available funds by seller debt', async () => {
    const { service, transaction } = reportWithRows(
      [{ currency: 'UZS' }],
      [{ bucket: 'pending', amount: '120' }, { bucket: 'available', amount: '300' },
        { bucket: 'reserved', amount: '40' }, { bucket: 'paid_out', amount: '90' },
        { bucket: 'payout_fee', amount: '10' }, { bucket: 'debt', amount: '-25' }],
      [{ reserved: '40', paid: '100' }],
      [{ order_id: 'held-order', bucket: 'pending', amount: '120' },
        { order_id: 'open-order', bucket: 'available', amount: '300' },
        { order_id: 'open-order', bucket: 'reserved', amount: '40' }],
      [{ held: true }], [{ held: false }],
    );
    const report = await service.seller(id);
    expect(transaction).toHaveBeenCalledWith('REPEATABLE READ', expect.any(Function));
    expect(report.differences).toEqual([]);
    expect(report.settlement).toEqual({ pending: '0', blocked: '160', available: '275', debt: '25' });
  });

  it('flags payout differences and floors available funds at zero after debt', async () => {
    const { service } = reportWithRows(
      [{ currency: 'UZS' }],
      [{ bucket: 'available', amount: '5' }, { bucket: 'reserved', amount: '9' },
        { bucket: 'paid_out', amount: '4' }, { bucket: 'payout_fee', amount: '1' },
        { bucket: 'debt', amount: '-12' }],
      [{ reserved: '8', paid: '6' }],
      [{ order_id: 'order', bucket: 'available', amount: '5' },
        { order_id: 'order', bucket: 'reserved', amount: '9' }],
      [{ held: false }],
    );
    const report = await service.seller(id);
    expect(report.differences).toEqual(['reservation_mismatch', 'paid_payout_mismatch']);
    expect(report.settlement).toEqual({ pending: '0', blocked: '9', available: '0', debt: '12' });
  });
});
