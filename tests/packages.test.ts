import { describe, expect, it } from 'vitest';
import { bestValue, countdown, DEFAULT_PLANS, invoiceLabel, msLeft, offerOf, packageState, type PackageOrder } from '../src/dashboard/packages';

const DAY = 86_400_000;

describe('booth packages on the dashboard', () => {
  it('offers the promo price until the promo ends, and the normal price after', () => {
    const saved = DEFAULT_PLANS;
    expect(saved.promo_until).toBe('2027-02-28');
    const during = offerOf(saved, '2027-02-28');
    expect(during.promo).toBe(true);
    expect(during.plans.map((plan) => [plan.name, plan.days, plan.normal, plan.price])).toEqual([
      ['Harian', 1, 15_000, 10_000],
      ['Mingguan', 7, 30_000, 25_000],
      ['1 Bulan', 30, 50_000, 45_000],
      ['3 Bulan', 90, 135_000, 120_000],
      ['6 Bulan', 180, 250_000, 225_000],
      ['12 Bulan', 365, 450_000, 425_000],
    ]);
    const after = offerOf(saved, '2027-03-01');
    expect(after.promo).toBe(false);
    expect(after.plans.every((plan) => plan.price === plan.normal)).toBe(true);
    // No end date: the promo price simply stays.
    expect(offerOf({ ...DEFAULT_PLANS, promo_until: null }, '2030-01-01').plans[0].price).toBe(10_000);
  });

  it('leaves out a package that is not sold, and ignores a promo that is not cheaper', () => {
    const offer = offerOf(
      {
        plans: [
          { id: 'a', name: 'A', days: 30, normal: 50_000, promo: 60_000, active: true },
          { id: 'b', name: 'B', days: 7, normal: 20_000, promo: null, active: false },
        ],
        promo_until: null,
      },
      '2026-12-20',
    );
    expect(offer.plans).toEqual([{ id: 'a', name: 'A', days: 30, normal: 50_000, price: 50_000 }]);
    expect(offer.promo).toBe(false);
  });

  it('marks the cheapest day as the best value, and nothing when there is no choice', () => {
    const { plans } = offerOf(DEFAULT_PLANS, '2026-12-20');
    expect(bestValue(plans)).toBe('12-bulan');
    expect(bestValue(plans.slice(0, 1))).toBeNull();
    expect(bestValue([])).toBeNull();
  });

  it('counts an order down by the server\'s clock, not the computer\'s', () => {
    const order = { now: '2026-12-20T04:00:00Z', expires_at: '2026-12-20T05:00:00Z' } as PackageOrder;
    // The answer arrived at "1000" on a clock that is years off; 90 seconds later 58:30 are left.
    expect(msLeft(order, 1000, 1000)).toBe(3_600_000);
    expect(countdown(msLeft(order, 1000, 91_000))).toBe('58:30');
    expect(countdown(msLeft(order, 1000, 1000 + 2 * 3_600_000))).toBe('00:00');
    expect(countdown(3_600_000)).toBe('60:00');
  });

  it('writes the invoice number the way it is read out', () => {
    expect(invoiceLabel('HS2612207K2QX9AB')).toBe('#HS-261220-7K2QX9AB');
    expect(invoiceLabel('LAIN')).toBe('#LAIN');
  });

  it('tells a running package from one about to end and one that is over', () => {
    const now = Date.parse('2026-12-20T04:00:00Z');
    expect(packageState(null, now)).toMatchObject({ active: false, label: 'Langganan: tidak aktif' });
    expect(packageState(new Date(now - 1000).toISOString(), now)).toMatchObject({ active: false });
    const soon = packageState(new Date(now + DAY).toISOString(), now);
    expect(soon).toMatchObject({ active: true, tag: 'warn' });
    expect(soon.label).toMatch(/^Langganan: aktif s\/d /);
    expect(packageState(new Date(now + 30 * DAY).toISOString(), now)).toMatchObject({ active: true, tag: 'ok' });
  });
});
