/**
 * Paying for one booth's package. The order itself is opened by the database (sub_begin), with the
 * price counted there; this makes its QRIS on the platform's own DOKU account, tells the dashboard
 * whether it has been paid, and picks a payment back up when its window was closed half-way.
 *
 * Called by a signed-in dashboard account, so each call first asks Supabase Auth whose token it was
 * handed; the database then says whether that account may touch the order's franchise.
 */
import { callerOf, UUID } from './accounts.ts';
import { createDoku, DokuError } from './doku.ts';
import { rpc, type Env, type Reply } from './handlers.ts';

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Seconds a QR is still asked about after its time ran out, for a payment that was already on its way. */
const GRACE_MS = 15_000;
/** A QR with less time than this left is not worth showing. */
const SHORTEST_MS = 60_000;

/** One order as the database hands it out. */
export interface SubOrder {
  error?: string;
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
  status: 'pending' | 'paid' | 'expired' | 'failed';
  provider_ref: string | null;
  qr: string | null;
  expires_at: string;
  paid_at: string | null;
  /** Until when the booth's package runs once this order is paid. */
  until: string | null;
  created_at: string;
}

interface Settled {
  status: string;
  until: string | null;
}

/** What the dashboard is told about an order: never DOKU's own reference numbers. */
function shown(order: SubOrder, status: string = order.status, until: string | null = order.until): Record<string, unknown> {
  const { provider_ref: _ref, error: _error, qr, ...rest } = order;
  return { ...rest, status, until, qr: status === 'pending' ? qr : null };
}

const NOT_READY = 'Akun DOKU platform belum siap menerima pembayaran paket. Hubungi pemilik platform.';

/**
 * Settles an order that is still open, as far as DOKU's answer allows: paid, failed, or closed once
 * its time is up. One that DOKU cannot be asked about right now stays open.
 */
async function resolve(order: SubOrder, env: Env, fetchFn: Fetch, now: () => Date): Promise<Settled> {
  const settle = (status: string, detail: unknown) => rpc<Settled>(env, fetchFn, 'sub_settle', { p_id: order.id, p_status: status, p_detail: detail });
  const ranOut = now().getTime() > Date.parse(order.expires_at) + GRACE_MS;

  // No QR was ever made, so there is nothing anyone could have paid.
  if (!order.provider_ref || !env.doku) {
    return ranOut ? settle('expired', { reason: 'no-qr' }) : { status: 'pending', until: null };
  }
  const doku = createDoku(env.doku, fetchFn, now);
  const refs = { partnerRef: order.invoice_no, providerRef: order.provider_ref };
  let asked: { state: string; detail: unknown };
  try {
    asked = await doku.queryQr(refs);
  } catch (cause) {
    console.error('subscription query', cause instanceof Error ? cause.message : cause);
    return { status: 'pending', until: null };
  }
  if (asked.state === 'paid') return settle('paid', { query: asked.detail });
  if (asked.state === 'failed') return settle('failed', { query: asked.detail });
  if (!ranOut) return { status: 'pending', until: null };
  // Unpaid and out of time: close it at DOKU too, so it does not linger there as pending.
  const closed = await doku.expireQr(refs).catch((cause: unknown) => ({ expireError: cause instanceof Error ? cause.message : String(cause) }));
  return settle('expired', { query: asked.detail, expire: closed });
}

/** subscription, action "pay": makes the order's QRIS, or hands back the one it already has. */
async function pay(order: SubOrder, env: Env, fetchFn: Fetch, now: () => Date): Promise<Reply> {
  if (order.status !== 'pending') return { status: 200, body: shown(order) };
  if (order.qr && order.provider_ref) {
    // Already made: say first whether it has been paid in the meantime.
    const settled = await resolve(order, env, fetchFn, now);
    return { status: 200, body: shown(order, settled.status, settled.until) };
  }
  const expiresAt = new Date(Date.parse(order.expires_at));
  if (expiresAt.getTime() - now().getTime() < SHORTEST_MS) {
    const settled = await rpc<Settled>(env, fetchFn, 'sub_settle', { p_id: order.id, p_status: 'expired', p_detail: { reason: 'no-qr' } });
    return { status: 200, body: shown(order, settled.status, settled.until) };
  }
  // The order stays open: once the platform's keys are in place the same order can be paid.
  if (!env.doku) return { status: 200, body: { error: 'not-configured', message: NOT_READY } };

  try {
    const made = await createDoku(env.doku, fetchFn, now).generateQr({ partnerRef: order.invoice_no, amount: order.amount, expiresAt });
    await rpc(env, fetchFn, 'sub_attach', { p_id: order.id, p_provider_ref: made.providerRef, p_qr: made.qr, p_detail: { generate: made.detail } });
    return { status: 200, body: shown({ ...order, qr: made.qr, provider_ref: made.providerRef }) };
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Gagal membuat QR.';
    const code = cause instanceof DokuError ? cause.code : 'error';
    console.error('subscription pay', code, message);
    await rpc(env, fetchFn, 'sub_settle', {
      p_id: order.id,
      p_status: 'failed',
      p_detail: { error: { code, message, detail: cause instanceof DokuError ? cause.detail : null } },
    }).catch(() => undefined);
    return { status: 200, body: { error: code === 'config' ? 'not-configured' : 'provider', message: code === 'config' ? NOT_READY : message } };
  }
}

/**
 * subscription: pay (make the QRIS of an order), status (has it been paid?), resume (the payment a
 * booth still has under way, if any).
 */
export async function handleSubscription(
  input: Record<string, unknown>,
  bearer: string,
  env: Env,
  fetchFn: Fetch = fetch,
  now: () => Date = () => new Date(),
): Promise<Reply> {
  const caller = await callerOf(env, fetchFn, bearer);
  if (!caller) return { status: 200, body: { error: 'signed-out' } };
  const action = text(input.action);

  if (action === 'resume') {
    const deviceId = text(input.device_id);
    if (!UUID.test(deviceId)) return { status: 200, body: { error: 'bad-request' } };
    const order = await rpc<SubOrder | null>(env, fetchFn, 'sub_order_open', { p_user: caller.id, p_device: deviceId });
    if (!order) return { status: 200, body: { status: 'none' } };
    const settled = await resolve(order, env, fetchFn, now);
    // Only a payment still waiting, or one that just turned out paid, is worth picking up.
    if (settled.status !== 'pending' && settled.status !== 'paid') return { status: 200, body: { status: 'none' } };
    return { status: 200, body: shown(order, settled.status, settled.until) };
  }

  if (action !== 'pay' && action !== 'status') return { status: 200, body: { error: 'bad-request' } };
  const orderId = text(input.order_id);
  if (!UUID.test(orderId)) return { status: 200, body: { error: 'bad-request' } };
  const order = await rpc<SubOrder>(env, fetchFn, 'sub_order_get', { p_user: caller.id, p_id: orderId });
  if (order.error || !order.id) return { status: 200, body: { error: order.error ?? 'not-found' } };

  if (action === 'pay') return pay(order, env, fetchFn, now);
  if (order.status !== 'pending') return { status: 200, body: shown(order) };
  const settled = await resolve(order, env, fetchFn, now);
  return { status: 200, body: shown(order, settled.status, settled.until) };
}
