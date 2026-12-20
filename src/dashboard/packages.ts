/**
 * A booth's own package: what is on offer, what an order looks like, and how the dashboard words where
 * a booth stands. The prices that count are the server's (supabase/schema.sql, sub_plans); what is here
 * mirrors them for the example dashboard and for showing the platform owner what a change will do.
 */

/** A package as it is offered today: `price` is what is charged, `normal` what it costs outside a promo. */
export interface Plan {
  id: string;
  name: string;
  days: number;
  normal: number;
  price: number;
}

export interface PlanOffer {
  plans: Plan[];
  /** At least one package is cheaper than its normal price right now. */
  promo: boolean;
  /** Last day of the promo prices (YYYY-MM-DD), or null when they have no end. */
  promo_until: string | null;
}

/** A package as the platform owner keeps it. */
export interface SavedPlan {
  id: string;
  name: string;
  days: number;
  normal: number;
  /** null: no promo price. */
  promo: number | null;
  active: boolean;
}

export interface SavedPlans {
  plans: SavedPlan[];
  promo_until: string | null;
}

/** The list every installation starts with; the same as sub_default_plans() in the schema. */
export const DEFAULT_PLANS: SavedPlans = {
  plans: [
    { id: 'harian', name: 'Harian', days: 1, normal: 15_000, promo: 10_000, active: true },
    { id: 'mingguan', name: 'Mingguan', days: 7, normal: 30_000, promo: 25_000, active: true },
    { id: '1-bulan', name: '1 Bulan', days: 30, normal: 50_000, promo: 45_000, active: true },
    { id: '3-bulan', name: '3 Bulan', days: 90, normal: 135_000, promo: 120_000, active: true },
    { id: '6-bulan', name: '6 Bulan', days: 180, normal: 250_000, promo: 225_000, active: true },
    { id: '12-bulan', name: '12 Bulan', days: 365, normal: 450_000, promo: 425_000, active: true },
  ],
  promo_until: '2027-02-28',
};

/** What is offered on `today` (YYYY-MM-DD, as Jakarta counts it): the promo price until its last day, the normal price after. */
export function offerOf(saved: SavedPlans, today: string): PlanOffer {
  const promoOn = !saved.promo_until || today <= saved.promo_until;
  const plans = saved.plans
    .filter((plan) => plan.active)
    .map((plan) => ({
      id: plan.id,
      name: plan.name,
      days: plan.days,
      normal: plan.normal,
      price: promoOn && plan.promo !== null && plan.promo >= 1 && plan.promo < plan.normal ? plan.promo : plan.normal,
    }))
    .sort((a, b) => a.days - b.days || a.normal - b.normal);
  return { plans, promo: plans.some((plan) => plan.price < plan.normal), promo_until: saved.promo_until };
}

/** The package that costs least per day, when there is a choice and one is really cheapest. */
export function bestValue(plans: Plan[]): string | null {
  if (plans.length < 2) return null;
  const ranked = [...plans].sort((a, b) => a.price / a.days - b.price / b.days);
  return ranked[0].price / ranked[0].days < ranked[1].price / ranked[1].days ? ranked[0].id : null;
}

export type OrderStatus = 'pending' | 'paid' | 'expired' | 'failed';

/** One order for one booth's package. */
export interface PackageOrder {
  id: string;
  invoice_no: string;
  device_id: string | null;
  device_name: string;
  device_code: string;
  plan_id: string;
  plan_name: string;
  days: number;
  normal: number;
  amount: number;
  status: OrderStatus;
  /** What the QRIS code holds, once it was made and for as long as it can be paid. */
  qr: string | null;
  expires_at: string;
  /** Until when the booth's package runs, once this order is paid. */
  until: string | null;
  /** The server's clock when it answered, so a countdown does not depend on this computer's. */
  now: string;
}

/** How long an order may still be paid, counted from when the server answered. */
export function msLeft(order: Pick<PackageOrder, 'expires_at' | 'now'>, answeredAt: number, at: number): number {
  return Date.parse(order.expires_at) - Date.parse(order.now) - (at - answeredAt);
}

/** "#HS-261220-7K2QX3MP": the invoice number as people read it out. */
export function invoiceLabel(invoiceNo: string): string {
  return /^HS\d{6}./.test(invoiceNo) ? `#HS-${invoiceNo.slice(2, 8)}-${invoiceNo.slice(8)}` : `#${invoiceNo}`;
}

/** "59:41" */
export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Which franchises sell packages per booth, and until when each booth's own runs. */
export interface BoothPackages {
  per_booth: boolean;
  /** By device id; null for a booth without a package. */
  until: Record<string, string | null>;
  /** The server's clock when it answered. */
  now: string;
  /** Booths with a QRIS that was made and not heard of since: worth asking about again. */
  open: string[];
}

const DAY = 86_400_000;
const DATE = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** When a package ends, as short as is still exact enough: the hour too for one that ends within two days. */
export function untilLabel(until: string, now: number): string {
  const at = Date.parse(until);
  return at - now < 2 * DAY ? DATE_TIME.format(at) : DATE.format(at);
}

export interface PackageState {
  active: boolean;
  /** ok: running · warn: ends within three days · err: none, or run out. */
  tag: 'ok' | 'warn' | 'err';
  label: string;
}

/** Where a booth's own package stands. */
export function packageState(until: string | null, now: number): PackageState {
  if (!until || Date.parse(until) <= now) return { active: false, tag: 'err', label: 'Langganan: tidak aktif' };
  return { active: true, tag: Date.parse(until) - now < 3 * DAY ? 'warn' : 'ok', label: `Langganan: aktif s/d ${untilLabel(until, now)}` };
}

/** What every package covers, as the offer lists it. */
export const PACKAGE_INCLUDES = ['Foto strip', 'Boomerang', 'Slideshow video', 'Konsep newspaper', 'AI (terbatas)', 'Welcome screen custom', 'Kode promo event'];
