import { describe, expect, it } from 'vitest';
import type { PaymentRow, Tx } from '../src/dashboard/api';
import { firstRows, fromPayment, fromStatic, mergePage, type QrisLine } from '../src/dashboard/Payments';

const minute = (n: number) => new Date(Date.UTC(2026, 11, 20, 3, 0) + n * 60_000).toISOString();

const payment = (n: number, extra: Partial<PaymentRow> = {}): PaymentRow => ({
  id: `p${n}`,
  device_name: 'Tablet 1',
  package_name: '1 lembar',
  amount: 15000,
  status: 'paid',
  partner_ref: `FS${n}`,
  provider_ref: `DK${n}`,
  created_at: minute(n),
  paid_at: minute(n),
  has_session: true,
  ...extra,
});

const session = (n: number, extra: Partial<Tx> = {}): Tx => ({
  id: `t${n}`,
  device_id: 'd1',
  device_name: 'Tablet 2',
  at: minute(n),
  session_no: n,
  frame: 'Klasik',
  package: '2 lembar',
  price: 25000,
  method: 'qris',
  voucher_code: null,
  prints: 2,
  share_code: null,
  staff_confirmed: true,
  payment_status: null,
  ...extra,
});

describe('Kasir QRIS with static QRIS', () => {
  it('shows a static QRIS session as confirmed by staff, or as one nobody checked', () => {
    expect(fromStatic(session(7))).toMatchObject({ kind: 'static', status: { label: 'Dikonfirmasi PIN' }, paidAt: minute(7), reference: 'Sesi 007', amount: 25000 });
    expect(fromStatic(session(8, { staff_confirmed: false }))).toMatchObject({ status: { label: 'Tanpa PIN', tag: 'warn' }, paidAt: null });
    expect(fromPayment(payment(3, { has_session: false }))).toMatchObject({ kind: 'dynamic', status: { label: 'Lunas tanpa sesi' }, reference: 'DK3' });
  });

  it('pages through both kinds together as if they were one list, newest first', () => {
    const dynamic = [30, 25, 12, 11, 4].map((n) => fromPayment(payment(n)));
    const fixed = [28, 20, 19, 5, 1].map((n) => fromStatic(session(n)));
    const all = [...dynamic, ...fixed].sort((a, b) => b.at.localeCompare(a.at));
    const pages: QrisLine[] = [];
    // Each page sees only the first offset + limit rows of each list, as the page asks for them.
    for (let offset = 0; offset < 10; offset += 3) pages.push(...mergePage(dynamic.slice(0, offset + 3), fixed.slice(0, offset + 3), offset, 3));
    expect(pages.map((line) => line.id)).toEqual(all.map((line) => line.id));
  });

  it('asks for long lists in pieces the server hands over, and stops at the end', async () => {
    const rows = Array.from({ length: 2300 }, (_, i) => i);
    const asked: [number, number][] = [];
    const load = async (offset: number, limit: number) => {
      asked.push([offset, limit]);
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    };
    const first = await firstRows(load, 2050);
    expect(first.rows).toEqual(rows.slice(0, 2050));
    expect(first.total).toBe(2300);
    expect(asked).toEqual([
      [0, 1000],
      [1000, 1000],
      [2000, 50],
    ]);
    asked.length = 0;
    expect((await firstRows(load, 5000)).rows.length).toBe(2300);
    expect(asked.at(-1)).toEqual([2000, 1000]);
  });
});
