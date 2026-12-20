import { EXTRA_COPY_PACKAGE, type PayMethod } from '../lib/log';
import { newShareCode } from '../lib/cloud/shared';
import { normalizeCode, voucherStatus, type VoucherStatus } from '../lib/vouchers';
import { DEFAULT_PLATFORM, type PlatformConfig } from '../lib/cloud/shared';
import {
  FORBIDDEN,
  newDeviceCode,
  newDevicePin,
  watchOnly,
  type Account,
  type AdminApi,
  type AiExamples,
  type BankAccount,
  type CustomFrameRow,
  type Device,
  type DokuState,
  type Franchise,
  type FranchiseRow,
  type GroupApi,
  type GroupRow,
  type MemberRow,
  type OwnerApi,
  type PaymentRow,
  type PayoutRow,
  type SubscriptionState,
  type Tx,
  type VoucherRow,
} from './api';
import { DEFAULT_PLANS, offerOf, type PackageOrder, type SavedPlans } from './packages';
import { dayKey, type StatRow } from './stats';

/** A small repeatable random source, so the sample data looks the same on every visit. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const MINUTE = 60_000;
const DAY = 86_400_000;

/** The AI styles as the server lists them (the words the AI is given stay on the server). */
const DEMO_STYLES = [
  { id: 'kartun', label: 'Kartun 3D' },
  { id: 'anime', label: 'Anime' },
  { id: 'komik', label: 'Komik' },
  { id: 'cat-air', label: 'Cat air' },
  { id: 'karikatur', label: 'Karikatur' },
];

/** A picture standing in for what the AI would draw, named after it: the example never calls the AI. */
async function standInPicture(name: string): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext('2d')!;
  // A colour of its own for each name, so the pictures can be told apart.
  const hue = [...name].reduce((sum, letter) => sum + letter.charCodeAt(0) * 7, 0) % 360;
  const fill = context.createLinearGradient(0, 0, 640, 480);
  fill.addColorStop(0, `hsl(${hue} 70% 62%)`);
  fill.addColorStop(1, `hsl(${(hue + 60) % 360} 70% 38%)`);
  context.fillStyle = fill;
  context.fillRect(0, 0, 640, 480);
  context.fillStyle = 'rgb(255 255 255 / 0.85)';
  for (const x of [230, 410]) {
    context.beginPath();
    context.arc(x, 210, 62, 0, Math.PI * 2);
    context.fill();
    context.fillRect(x - 85, 290, 170, 190);
  }
  context.fillStyle = '#fff';
  context.font = '700 40px system-ui, sans-serif';
  context.textAlign = 'center';
  context.fillText(name, 320, 70);
  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gambar contoh tidak bisa dibuat.'))), 'image/png'));
}
/** The example's admin grup. */
const GROUP_EMAIL = 'wilayah@contoh.id';

interface DemoFranchise extends Franchise {
  active: boolean;
  paid_until: string | null;
  note: string | null;
  created_at: string;
  seed: number;
  booths: string[];
  /** The AI version of a photo: sold to this franchise or not, its monthly limit, and how many it made this month. */
  ai: { enabled: boolean; limit: number; month: number };
  /** The platform's line at the bottom of its receipts was switched off by the platform owner; absent means it is printed. */
  noReceiptLine?: boolean;
  /** Each booth runs on a package of its own; the franchise's date is not used. */
  perBooth?: boolean;
  /**
   * Titip saldo: `on` is the franchise's own choice (made at `agreedAt`), `blocked` the platform owner's stop.
   * `books` says its example QRIS count as money in the wallet: true once it has ever been on.
   */
  wallet: { on: boolean; blocked: boolean; agreedAt: string | null; books: boolean };
}

const NO_WALLET = { on: false, blocked: false, agreedAt: null, books: false };

const today = () => new Date().toISOString().slice(0, 10);
const dayFrom = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

function stateOf(franchise: Pick<DemoFranchise, 'active' | 'paid_until' | 'perBooth'>, graceDays: number): SubscriptionState {
  if (!franchise.active) return 'suspended';
  if (franchise.perBooth || !franchise.paid_until || today() <= franchise.paid_until) return 'active';
  return today() <= new Date(Date.parse(franchise.paid_until) + graceDays * DAY).toISOString().slice(0, 10) ? 'grace' : 'expired';
}

/**
 * Sample data kept in memory, for looking at the dashboard before Supabase is
 * connected: a platform owner with three franchises. Everything works, and
 * everything is forgotten on reload.
 */
export function createDemo(): {
  account: Account;
  financeAccount: Account;
  groupAccount: Account;
  admin: AdminApi;
  group: GroupApi;
  /** `watching`: as the example's admin grup sees it, which is everything of its franchises and no way to change it. */
  apiFor(franchise: Franchise, watching?: boolean): OwnerApi;
} {
  let platform: PlatformConfig = { ...DEFAULT_PLATFORM };
  let plans: SavedPlans = structuredClone(DEFAULT_PLANS);
  let franchises: DemoFranchise[] = [
    { id: 'demo-pusat', name: 'Foto Senja', active: true, paid_until: null, note: 'Booth milik sendiri', created_at: new Date(Date.now() - 60 * DAY).toISOString(), seed: 7, booths: ['Booth Kafe Senja', 'Booth Mal Lantai 2', 'Booth Acara'], ai: { enabled: true, limit: 300, month: 61 }, wallet: { ...NO_WALLET }, perBooth: true },
    { id: 'demo-budi', name: 'Booth Budi', active: true, paid_until: dayFrom(4), note: 'Transfer tiap tanggal 5', created_at: new Date(Date.now() - 26 * DAY).toISOString(), seed: 21, booths: ['Tablet Budi 1', 'Tablet Budi 2'], ai: { enabled: true, limit: 100, month: 25 }, wallet: { on: true, blocked: false, agreedAt: new Date(Date.now() - 20 * DAY).toISOString(), books: true } },
    { id: 'demo-citra', name: 'Citra Photo', active: true, paid_until: dayFrom(-3), note: null, created_at: new Date(Date.now() - 34 * DAY).toISOString(), seed: 33, booths: ['Tablet Citra'], ai: { enabled: false, limit: 300, month: 0 }, wallet: { ...NO_WALLET } },
  ];
  // Titip saldo: where each franchise wants its money sent, and what it has asked for so far.
  const banks = new Map<string, BankAccount>([['demo-budi', { bank: 'BCA', account_no: '0000 1111 22', holder: 'Budi Santoso' }]]);
  let payouts: PayoutRow[] = [
    { id: 'demo-payout-1', franchise_id: 'demo-budi', amount: 400_000, status: 'paid', bank: banks.get('demo-budi')!, requested_at: new Date(Date.now() - 16 * DAY).toISOString(), settled_at: new Date(Date.now() - 15 * DAY).toISOString(), note: 'Transfer BCA, ref 778899', settled_by: 'keuangan@contoh.id' },
    { id: 'demo-payout-2', franchise_id: 'demo-budi', amount: 250_000, status: 'requested', bank: banks.get('demo-budi')!, requested_at: new Date(Date.now() - 2 * 3600_000).toISOString(), settled_at: null, note: null },
  ];
  const members = new Map<string, MemberRow[]>([
    ['demo-budi', [{ user_id: 'demo-u1', email: 'budi@contoh.id', created_at: new Date(Date.now() - 26 * DAY).toISOString(), last_sign_in_at: new Date(Date.now() - DAY).toISOString(), must_change_password: false }]],
    ['demo-citra', [{ user_id: 'demo-u2', email: 'citra@contoh.id', created_at: new Date(Date.now() - 34 * DAY).toISOString(), last_sign_in_at: null, must_change_password: true }]],
  ]);
  // Admin grup: who watches which franchises. The example has one, for two of the three.
  let groups: GroupRow[] = [
    { user_id: 'demo-g1', email: GROUP_EMAIL, created_at: new Date(Date.now() - 12 * DAY).toISOString(), last_sign_in_at: new Date(Date.now() - 3 * 3600_000).toISOString(), must_change_password: false, franchises: ['demo-budi', 'demo-citra'] },
  ];
  const apis = new Map<string, OwnerApi>();
  const find = (id: string) => franchises.find((franchise) => franchise.id === id);
  const watched = () => groups.find((user) => user.email === GROUP_EMAIL)?.franchises ?? [];

  const ownerApiFor = (franchise: Franchise): OwnerApi => {
    const known = find(franchise.id);
    const existing = apis.get(franchise.id);
    if (existing) return { ...existing, franchise };
    const made = createDemoApi(franchise, known?.seed ?? 5, known?.booths ?? ['Tablet 1'], {
      platform: () => platform,
      subscription: () => find(franchise.id) ?? { active: true, paid_until: null },
      packages: { perBooth: () => find(franchise.id)?.perBooth === true, plans: () => plans },
      wallet: {
        state: () => find(franchise.id)?.wallet ?? NO_WALLET,
        choose: (on) => {
          franchises = franchises.map((row) =>
            row.id !== franchise.id ? row : { ...row, wallet: on ? { ...row.wallet, on: true, books: true, agreedAt: new Date().toISOString() } : { ...row.wallet, on: false } },
          );
        },
        payouts: () => payouts.filter((row) => row.franchise_id === franchise.id),
        request: (row) => void (payouts = [row, ...payouts]),
        bank: () => banks.get(franchise.id) ?? null,
        saveBank: (account) => void banks.set(franchise.id, account),
      },
    });
    apis.set(franchise.id, made);
    return made;
  };

  // Finance staff of the example: one who has been at it for a while.
  let finance: MemberRow[] = [
    { user_id: 'demo-finance-1', email: 'keuangan@contoh.id', created_at: new Date(Date.now() - 20 * DAY).toISOString(), last_sign_in_at: new Date(Date.now() - 2 * DAY).toISOString(), must_change_password: false },
  ];
  // One account, one role: an email already in use anywhere is not given another.
  const emailTaken = (email: string) =>
    finance.some((user) => user.email === email) || groups.some((user) => user.email === email) || [...members.values()].flat().some((member) => member.email === email);
  // Who the example is being looked at as, for the "settled by" of a payout.
  const viewer = () => (location.hash.startsWith('#finance') ? 'keuangan@contoh.id' : 'pemilik@contoh.id');

  // AI style examples: none yet, as on a new platform. The example draws its own stand-ins; nothing goes to the AI.
  let examples: AiExamples = { sample: '', styles: DEMO_STYLES.map((style) => ({ ...style, example: '' })) };

  const admin: AdminApi = {
    demo: true,
    async listFranchises() {
      const rows: FranchiseRow[] = await Promise.all(
        franchises.map(async (franchise) => {
          const api = apiFor(franchise);
          const devices = await api.listDevices();
          const month = await api.dailyStats(new Date(Date.now() - 30 * DAY), new Date(Date.now() + DAY));
          const seen = devices.map((device) => device.last_seen_at).filter((at): at is string => at !== null).sort();
          return {
            id: franchise.id,
            name: franchise.name,
            active: franchise.active,
            paid_until: franchise.paid_until,
            note: franchise.note,
            state: stateOf(franchise, platform.graceDays),
            created_at: franchise.created_at,
            devices: devices.length,
            devices_online: devices.filter((device) => device.last_seen_at && Date.now() - Date.parse(device.last_seen_at) < 3 * MINUTE).length,
            last_seen_at: seen[seen.length - 1] ?? null,
            members: members.get(franchise.id)?.length ?? 0,
            sessions_30d: month.reduce((sum, row) => sum + row.sessions, 0),
            revenue_30d: month.reduce((sum, row) => sum + row.revenue, 0),
            ai_enabled: franchise.ai.enabled,
            ai_monthly_limit: franchise.ai.limit,
            ai_month: franchise.ai.month,
            receipt_line: franchise.noReceiptLine !== true,
            per_booth: franchise.perBooth === true,
            wallet_enabled: franchise.wallet.on,
            wallet_blocked: franchise.wallet.blocked,
            wallet_agreed_at: franchise.wallet.agreedAt,
            wallet_available: (await api.walletSummary()).available,
          };
        }),
      );
      return { today: today(), graceDays: platform.graceDays, franchises: rows };
    },
    async saveFranchise(input) {
      if (input.id === null) {
        const id = `demo-${crypto.randomUUID().slice(0, 8)}`;
        franchises = [...franchises, { id, name: input.name, active: input.active, paid_until: input.paid_until, note: input.note || null, created_at: new Date().toISOString(), seed: 0, booths: [], ai: { enabled: false, limit: 300, month: 0 }, wallet: { ...NO_WALLET } }];
        return id;
      }
      franchises = franchises.map((franchise) =>
        franchise.id === input.id ? { ...franchise, name: input.name, active: input.active, paid_until: input.paid_until, note: input.note || null } : franchise,
      );
      return input.id;
    },
    async allowFranchiseWallet(id, allowed) {
      // Stopping it also switches it off; allowing it again leaves the choice to the franchise.
      franchises = franchises.map((franchise) =>
        franchise.id === id ? { ...franchise, wallet: { ...franchise.wallet, blocked: !allowed, on: franchise.wallet.on && allowed } } : franchise,
      );
    },
    async payoutBoard() {
      const wallets = await Promise.all(
        franchises
          .filter((franchise) => franchise.wallet.on || franchise.wallet.books || payouts.some((row) => row.franchise_id === franchise.id))
          .map(async (franchise) => {
            const summary = await apiFor(franchise).walletSummary();
            return { id: franchise.id, name: franchise.name, enabled: franchise.wallet.on, blocked: franchise.wallet.blocked, available: summary.available, pending: summary.pending, paid_out: summary.paid_out, fees: summary };
          }),
      );
      const name = (id: string) => find(id)?.name ?? '';
      return {
        requests: payouts.map((row) => ({ ...row, franchise: name(row.franchise_id), settled_by: row.settled_by ?? null })).sort((a, b) => Number(b.status === 'requested') - Number(a.status === 'requested') || b.requested_at.localeCompare(a.requested_at)),
        wallets: wallets.map(({ fees: _fees, ...wallet }) => wallet),
        platform_fees: wallets.reduce((sum, wallet) => sum + wallet.fees.fees_platform, 0),
        doku_fees: wallets.reduce((sum, wallet) => sum + wallet.fees.fees_doku, 0),
        held: wallets.reduce((sum, wallet) => sum + wallet.available + wallet.pending, 0),
      };
    },
    async settlePayout(id, paid, note) {
      payouts = payouts.map((row) =>
        row.id === id && row.status === 'requested'
          ? { ...row, status: paid ? 'paid' : 'rejected', settled_at: new Date().toISOString(), note: note.trim() || null, settled_by: typeof location === 'undefined' ? 'pemilik@contoh.id' : viewer() }
          : row,
      );
    },
    async listGroups() {
      return structuredClone(groups);
    },
    async addGroup(email) {
      if (emailTaken(email)) throw new Error('Email itu sudah dipakai akun lain.');
      const id = crypto.randomUUID();
      groups = [...groups, { user_id: id, email, created_at: new Date().toISOString(), last_sign_in_at: null, must_change_password: true, franchises: [] }];
      return id;
    },
    async setGroupFranchises(userId, franchiseIds) {
      const known = franchiseIds.filter((id) => find(id));
      groups = groups.map((user) => (user.user_id === userId ? { ...user, franchises: known } : user));
    },
    async setGroupPassword(userId) {
      groups = groups.map((user) => (user.user_id === userId ? { ...user, must_change_password: true } : user));
    },
    async removeGroup(userId) {
      groups = groups.filter((user) => user.user_id !== userId);
    },
    async listFinance() {
      return structuredClone(finance);
    },
    async addFinance(email) {
      if (emailTaken(email)) throw new Error('Email itu sudah dipakai akun lain.');
      finance = [...finance, { user_id: crypto.randomUUID(), email, created_at: new Date().toISOString(), last_sign_in_at: null, must_change_password: true }];
    },
    async setFinancePassword(userId) {
      finance = finance.map((user) => (user.user_id === userId ? { ...user, must_change_password: true } : user));
    },
    async removeFinance(userId) {
      finance = finance.filter((user) => user.user_id !== userId);
    },
    async setFranchiseReceiptLine(id, shown) {
      franchises = franchises.map((franchise) => (franchise.id === id ? { ...franchise, noReceiptLine: !shown } : franchise));
    },
    async setFranchisePerBooth(id, on) {
      franchises = franchises.map((franchise) => (franchise.id === id ? { ...franchise, perBooth: on } : franchise));
    },
    async getPlans() {
      return structuredClone(plans);
    },
    async savePlans(saved, promoUntil) {
      plans = { plans: structuredClone(saved), promo_until: promoUntil };
    },
    async setFranchiseAi(id, enabled, monthlyLimit) {
      franchises = franchises.map((franchise) => (franchise.id === id ? { ...franchise, ai: { ...franchise.ai, enabled, limit: monthlyLimit } } : franchise));
    },
    async deleteFranchise(id) {
      franchises = franchises.filter((franchise) => franchise.id !== id);
      apis.delete(id);
      members.delete(id);
      groups = groups.map((user) => ({ ...user, franchises: user.franchises.filter((watchedId) => watchedId !== id) }));
    },
    async listMembers(franchiseId) {
      return structuredClone(members.get(franchiseId) ?? []);
    },
    async addMember(franchiseId, email) {
      if (emailTaken(email)) throw new Error('Email itu sudah dipakai akun lain.');
      members.set(franchiseId, [
        ...(members.get(franchiseId) ?? []),
        { user_id: crypto.randomUUID(), email, created_at: new Date().toISOString(), last_sign_in_at: null, must_change_password: true },
      ]);
    },
    async setMemberPassword(userId) {
      for (const list of members.values()) for (const member of list) if (member.user_id === userId) member.must_change_password = true;
    },
    async removeMember(userId) {
      for (const [id, list] of members) members.set(id, list.filter((member) => member.user_id !== userId));
    },
    async getPlatform() {
      return { ...platform };
    },
    async savePlatform(config) {
      platform = { ...config };
    },
    // The example has a key in place and a month's worth of use, so the page shows what it will look like.
    async aiStatus(check) {
      const status = { has_key: true, model: 'gemini-nano-banana-2.1', image_size: '1K', storage: true };
      return check ? { ...status, check: { ok: true, message: 'Google menerima API key ini dan mengenal model gemini-nano-banana-2.1.' } } : status;
    },
    async aiExamples() {
      return structuredClone(examples);
    },
    async aiDrawExample(style) {
      // Long enough to see the page wait, as it waits for the AI.
      await new Promise((resolve) => setTimeout(resolve, 700));
      return standInPicture(DEMO_STYLES.find((entry) => entry.id === style)?.label ?? 'Foto contoh');
    },
    async aiSaveExample(style, picture) {
      const address = URL.createObjectURL(picture);
      examples =
        style === 'sample'
          ? { ...examples, sample: address }
          : { ...examples, styles: examples.styles.map((entry) => (entry.id === style ? { ...entry, example: address } : entry)) };
      return address;
    },
    async aiClearExample(style) {
      examples =
        style === 'sample'
          ? { ...examples, sample: '' }
          : { ...examples, styles: examples.styles.map((entry) => (entry.id === style ? { ...entry, example: '' } : entry)) };
    },
    async aiUsage() {
      const used = franchises.filter((franchise) => franchise.ai.month > 0);
      return {
        done: used.reduce((sum, franchise) => sum + franchise.ai.month, 0),
        failed: used.length > 0 ? 3 : 0,
        last_error: null,
        franchises: used.map((franchise) => ({ id: franchise.id, name: franchise.name, done: franchise.ai.month })).sort((a, b) => b.done - a.done),
      };
    },
  };

  // What the example's admin grup has: the franchises picked for it, each as the platform owner's list shows it.
  const group: GroupApi = {
    async listFranchises() {
      const all = await admin.listFranchises();
      const mine = watched();
      return {
        today: all.today,
        graceDays: all.graceDays,
        franchises: all.franchises
          .filter((row) => mine.includes(row.id))
          .map(({ id, name, active, paid_until, state, created_at, devices, devices_online, last_seen_at, sessions_30d, revenue_30d }) => ({ id, name, active, paid_until, state, created_at, devices, devices_online, last_seen_at, sessions_30d, revenue_30d }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
    async getPlatform() {
      return { ...platform };
    },
  };

  const apiFor = (franchise: Franchise, watching = false): OwnerApi => {
    if (!watching) return ownerApiFor(franchise);
    // Like the server: a franchise that was not picked for the admin grup stays closed.
    const open = watched().includes(franchise.id);
    const api = ownerApiFor(franchise);
    return watchOnly({
      ...api,
      email: GROUP_EMAIL,
      superadmin: false,
      async status() {
        if (!open) throw new Error(FORBIDDEN);
        return api.status();
      },
      // Without the code and PIN that pair a tablet.
      async listDevices() {
        return (await api.listDevices()).map((device) => ({ ...device, code: '', pin: '', pin_fails: 0 }));
      },
    });
  };

  return {
    account: { email: 'pemilik@contoh.id', superadmin: true, finance: false, group: false, franchise: null, mustChangePassword: false },
    // What the example looks like to finance staff, opened at #finance.
    financeAccount: { email: 'keuangan@contoh.id', superadmin: false, finance: true, group: false, franchise: null, mustChangePassword: false },
    // And to an admin grup, opened with "?demo=grup".
    groupAccount: { email: GROUP_EMAIL, superadmin: false, finance: false, group: true, franchise: null, mustChangePassword: false },
    admin,
    group,
    apiFor,
  };
}

/** One franchise's sample data. */
function createDemoApi(
  franchise: Franchise,
  seed: number,
  booths: string[],
  shared: {
    platform: () => PlatformConfig;
    subscription: () => { active: boolean; paid_until: string | null; perBooth?: boolean };
    packages: { perBooth: () => boolean; plans: () => SavedPlans };
    wallet: {
      state: () => { on: boolean; blocked: boolean; agreedAt: string | null; books: boolean };
      choose: (on: boolean) => void;
      payouts: () => PayoutRow[];
      request: (row: PayoutRow) => void;
      bank: () => BankAccount | null;
      saveBank: (account: BankAccount) => void;
    };
  },
): OwnerApi {
  const random = seeded(seed || 1);
  const now = Date.now();
  const iso = (time: number) => new Date(time).toISOString();

  let devices: Device[] = booths
    .map((name, i) => ({ name, seen: [20_000, 50_000, 3 * DAY][i % 3], printer: i === 2 ? 'disconnected' : 'connected', queued: i === 1 ? 2 : 0 }))
    .map((d, i) => ({
    id: `${franchise.id}-${i}`,
    name: d.name,
    code: newDeviceCode(),
    pin: newDevicePin(),
    pin_fails: 0,
    frames: null,
    active: true,
    status: { printer: d.printer, transport: 'usb', queued: d.queued },
    paired: true,
    paired_at: iso(now - 40 * DAY),
    last_seen_at: iso(now - d.seen),
    settings_at: iso(now - 2 * DAY),
    created_at: iso(now - 41 * DAY),
  }));

  // Packages per booth, for the franchise that has them: one booth well covered, one about to run out, the rest without.
  const packageUntil = new Map<string, string>();
  [12 * DAY, 20 * 3_600_000].forEach((left, i) => devices[i] && packageUntil.set(devices[i].id, iso(now + left)));
  const orders = new Map<string, PackageOrder & { paidFrom: number | null }>();
  /** The example's QRIS is "paid" this long after it was shown, so the whole way to an active package can be seen. */
  const DEMO_PAID_AFTER = 8_000;
  const orderNow = (order: PackageOrder & { paidFrom: number | null }): PackageOrder => {
    if (order.status === 'pending' && order.paidFrom !== null && Date.now() >= order.paidFrom && order.device_id) {
      const from = Math.max(Date.parse(packageUntil.get(order.device_id) ?? '') || 0, Date.now());
      order.status = 'paid';
      order.until = iso(from + order.days * DAY);
      packageUntil.set(order.device_id, order.until);
    } else if (order.status === 'pending' && Date.now() > Date.parse(order.expires_at)) {
      order.status = 'expired';
    }
    const { paidFrom: _paidFrom, ...shown } = order;
    return { ...shown, qr: order.status === 'pending' ? order.qr : null, now: iso(Date.now()) };
  };
  const orderOf = (id: string) => {
    const order = orders.get(id);
    if (!order) throw new Error('Data itu tidak ditemukan.');
    return order;
  };

  const frameNames = ['Klasik', 'Kolase', 'Film', 'Polaroid', 'Nota'];
  const methods: PayMethod[] = ['cash', 'cash', 'qris', 'qris', 'qris', 'voucher'];
  const transactions: Tx[] = [];
  for (let back = devices.length > 0 ? 34 : -1; back >= 0; back--) {
    const date = new Date(now - back * DAY);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const count = Math.round((weekend ? 22 : 9) + random() * (weekend ? 16 : 8));
    for (let n = 0; n < count; n++) {
      const at = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 10, 0).getTime() + random() * 11 * 60 * MINUTE;
      if (at > now) continue;
      const device = devices[(random() < 0.5 ? 0 : random() < 0.75 ? 1 : 2) % devices.length];
      const double = random() < 0.25;
      const method = methods[Math.floor(random() * methods.length)];
      // Some QRIS guests pay with the shop's own QR picture (static QRIS): no automatic payment behind those.
      const pictureQr = method === 'qris' && n % 4 === 1;
      transactions.push({
        id: `${franchise.id}-tx-${back}-${n}`,
        device_id: device.id,
        device_name: device.name,
        at: iso(at),
        session_no: n + 1,
        frame: frameNames[Math.floor(random() * frameNames.length)],
        package: double ? '2 lembar' : '1 lembar',
        price: double ? 25000 : 15000,
        method,
        voucher_code: method === 'voucher' ? `FOTO-${newDeviceCode()}` : null,
        prints: double ? 2 : 1,
        share_code: back < 7 ? newShareCode() : null,
        // A few cash and static QRIS sessions were taken without the staff PIN, to show how they are marked.
        staff_confirmed: !((method === 'cash' && n % 5 === 0) || (pictureQr && n === 9)),
        payment_status: method === 'qris' && !pictureQr ? 'paid' : null,
      });
      // Now and then a second guest in the photo buys a copy of their own: a row for that payment alone.
      if (!double && n % 7 === 3) {
        const first = transactions[transactions.length - 1];
        transactions.push({
          ...first,
          id: `${first.id}-lagi`,
          at: iso(at + 60_000),
          package: EXTRA_COPY_PACKAGE,
          method: 'cash',
          voucher_code: null,
          prints: 1,
          staff_confirmed: true,
          payment_status: null,
        });
      }
    }
  }
  transactions.sort((a, b) => b.at.localeCompare(a.at));

  let vouchers: VoucherRow[] = Array.from({ length: 24 }, (_, i) => ({
    code: `FOTO-${newDeviceCode()}`,
    label: i < 12 ? 'Promo pembukaan' : 'Endorse',
    created_at: iso(now - (i < 12 ? 20 : 3) * DAY),
    expires_at: i < 12 ? iso(now - (i < 6 ? 2 : -10) * DAY) : null,
    used_at: i % 4 === 0 ? iso(now - (i + 1) * 3 * 60 * MINUTE) : null,
    used_by_name: i % 4 === 0 ? (devices[i % 2]?.name ?? 'Tablet') : null,
  }));
  // The franchise that takes QRIS through titip saldo has automatic QRIS on, like a real one that chose it.
  let outlet: unknown = shared.wallet.state().on ? { payment: { qris: true, qrisAuto: true } } : {};
  // Two frames of the franchise's own, one of them switched off, so the gallery shows how they are edited.
  const sampleFrame = (colour: string, photos: boolean) =>
    `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="384" height="900"><path fill="${colour}" fill-rule="evenodd" d="M0 0h384v900H0zM32 60h320v340H32zM32 440h320v340H32z"/>` +
        (photos ? '<path fill="#d9c9ec" d="M32 60h320v340H32zM32 440h320v340H32z"/>' : '') +
        '<text x="192" y="855" fill="#fff" font-family="sans-serif" font-size="44" font-weight="700" text-anchor="middle">HELLO!</text></svg>',
    )}`;
  const sampleLayout = { width: 384, height: 900, slots: [{ x: 32, y: 60, w: 320, h: 340 }, { x: 32, y: 440, w: 320, h: 340 }], print: 'dither' as const };
  let frames: (CustomFrameRow & { image: string })[] = [
    { id: 'contoh-merah', name: 'Hello Merah', blurb: '', layout: sampleLayout, image: sampleFrame('#c2452d', false), thumb: sampleFrame('#c2452d', true), active: true, updated_at: iso(now) },
    { id: 'contoh-biru', name: 'Hello Biru', blurb: '', layout: sampleLayout, image: sampleFrame('#2d5fc2', false), thumb: sampleFrame('#2d5fc2', true), active: false, updated_at: iso(now) },
  ];
  let doku: DokuState = {
    can_save: true,
    platform_ready: true,
    source: 'none',
    doku: { clientId: '', merchantId: '', terminalId: '', postalCode: '', sandbox: false, publicKeyPem: '' },
    has_keys: false,
    notify_url: 'https://contoh.supabase.co/functions/v1/doku-notify',
    updated_at: null,
  };

  // Every automatic QRIS session has a paid charge; a few charges ran out unpaid, and one was paid without a session.
  const payments: PaymentRow[] = transactions
    .filter((tx) => tx.method === 'qris' && tx.payment_status === 'paid')
    .slice(0, 60)
    .flatMap((tx, i) => {
      const base = { device_name: tx.device_name, package_name: tx.package, amount: tx.price, partner_ref: `FS${String(100000 + i)}`, provider_ref: `DK${String(700000 + i)}` };
      const paidRow: PaymentRow = { ...base, id: `${franchise.id}-pay-${i}`, status: 'paid', created_at: tx.at, paid_at: tx.at, has_session: i !== 3 };
      const unpaid: PaymentRow = { ...base, id: `${franchise.id}-pay-x${i}`, status: 'expired', created_at: iso(Date.parse(tx.at) - 6 * MINUTE), paid_at: null, has_session: false, provider_ref: `DK${String(800000 + i)}` };
      return i % 7 === 2 ? [paidRow, unpaid] : [paidRow];
    });

  const statusOf = (v: VoucherRow, at: number): VoucherStatus =>
    voucherStatus(
      { code: v.code, createdAt: 0, expiresAt: v.expires_at ? Date.parse(v.expires_at) : null, usedAt: v.used_at ? Date.parse(v.used_at) : null },
      at,
    );

  return {
    demo: true,
    email: 'pemilik@contoh.id',
    superadmin: true,
    readOnly: false,
    franchise,
    async signOut() {},
    async changePassword() {},
    async status() {
      const subscription = shared.subscription();
      const graceDays = shared.platform().graceDays;
      return { ...franchise, active: subscription.active, paid_until: subscription.perBooth ? null : subscription.paid_until, per_booth: subscription.perBooth === true, grace_days: graceDays, state: stateOf(subscription, graceDays), today: today(), wallet: shared.wallet.state().on || shared.wallet.state().books || shared.wallet.payouts().length > 0 };
    },
    async getPlatform() {
      return { ...shared.platform() };
    },
    async dokuGet() {
      return structuredClone(doku);
    },
    async dokuSave(fields) {
      if (!doku.has_keys && (!fields.secret_key || !fields.private_key_pem)) throw new Error('Secret Key dan private key belum diisi.');
      doku = {
        ...doku,
        source: 'saved',
        has_keys: true,
        updated_at: new Date().toISOString(),
        doku: {
          clientId: fields.client_id,
          merchantId: fields.merchant_id,
          terminalId: fields.terminal_id,
          postalCode: fields.postal_code,
          sandbox: fields.sandbox,
          publicKeyPem: fields.public_key_pem || doku.doku.publicKeyPem,
        },
      };
    },
    async dokuTest() {
      return doku.has_keys
        ? { ok: true, sure: true, message: 'Contoh: DOKU menerima Client ID, private key dan Secret Key.' }
        : { ok: false, message: 'Kunci DOKU belum diisi.' };
    },
    async dokuClear() {
      doku = { ...doku, source: 'none', has_keys: false, updated_at: null, doku: { clientId: '', merchantId: '', terminalId: '', postalCode: '', sandbox: false, publicKeyPem: '' } };
    },
    async listFrames() {
      return frames.map(({ image: _image, ...row }) => structuredClone(row));
    },
    async frameImage(id) {
      const found = frames.find((frame) => frame.id === id);
      if (!found) throw new Error('Data itu tidak ditemukan.');
      return found.image;
    },
    async saveFrame(input) {
      const updated_at = new Date().toISOString();
      if (input.id === null) {
        frames = [...frames, { id: crypto.randomUUID(), name: input.name, blurb: input.blurb, layout: input.layout, image: input.image ?? '', thumb: input.thumb ?? '', active: input.active, updated_at }];
      } else {
        frames = frames.map((frame) =>
          frame.id === input.id
            ? { ...frame, name: input.name, blurb: input.blurb, layout: input.layout, active: input.active, updated_at, image: input.image ?? frame.image, thumb: input.thumb ?? frame.thumb }
            : frame,
        );
      }
    },
    async deleteFrame(id) {
      frames = frames.filter((frame) => frame.id !== id);
    },
    async listDevices() {
      return structuredClone(devices);
    },
    async boothPackages() {
      // As on the server, where DOKU's notice closes an order whether or not anyone is looking.
      for (const order of orders.values()) orderNow(order);
      return {
        per_booth: shared.packages.perBooth(),
        until: Object.fromEntries(devices.map((d) => [d.id, packageUntil.get(d.id) ?? null])),
        now: iso(Date.now()),
        open: [...new Set([...orders.values()].flatMap((order) => (order.status === 'pending' && order.qr && order.device_id ? [order.device_id] : [])))],
      };
    },
    async listPlans() {
      return offerOf(shared.packages.plans(), today());
    },
    async beginPackage(deviceId, planId) {
      const device = devices.find((d) => d.id === deviceId);
      const plan = offerOf(shared.packages.plans(), today()).plans.find((p) => p.id === planId);
      if (!device) throw new Error('Data itu tidak ditemukan.');
      if (!plan) throw new Error('Paket itu sudah tidak tersedia. Pilih paket lagi.');
      const stamp = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(2, 10).replace(/-/g, '');
      const order = {
        id: crypto.randomUUID(), invoice_no: `HS${stamp}${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`,
        device_id: device.id, device_name: device.name, device_code: device.code, plan_id: plan.id, plan_name: plan.name,
        days: plan.days, normal: plan.normal, amount: plan.price, status: 'pending' as const, qr: null, expires_at: iso(Date.now() + 60 * MINUTE),
        until: null, now: iso(Date.now()), paidFrom: null,
      };
      orders.set(order.id, order);
      return orderNow(order);
    },
    async payPackage(orderId) {
      const order = orderOf(orderId);
      if (order.status === 'pending' && !order.qr) {
        // Not a code any bank will take: the example only shows what the screen looks like.
        order.qr = `CONTOH-QRIS-HELLO-SNAPLY-${order.invoice_no}-RP${order.amount}-TIDAK-BISA-DIBAYAR`;
        order.paidFrom = Date.now() + DEMO_PAID_AFTER;
      }
      return orderNow(order);
    },
    async packageStatus(orderId) {
      return orderNow(orderOf(orderId));
    },
    async resumePackage(deviceId) {
      const open = [...orders.values()].reverse().find((order) => order.device_id === deviceId && order.status === 'pending' && order.qr);
      const shown = open ? orderNow(open) : null;
      return shown && (shown.status === 'pending' || shown.status === 'paid') ? shown : null;
    },
    async createDevice(name) {
      devices.push({
        id: crypto.randomUUID(),
        name,
        code: newDeviceCode(),
        pin: newDevicePin(),
        pin_fails: 0,
        frames: null,
        active: true,
        status: {},
        paired: false,
        paired_at: null,
        last_seen_at: null,
        settings_at: null,
        created_at: iso(Date.now()),
      });
    },
    async updateDevice(id, patch) {
      const { unpair, ...columns } = patch;
      devices = devices.map((d) => (d.id === id ? { ...d, ...columns, ...(unpair ? { paired: false } : {}), ...(columns.pin ? { pin_fails: 0 } : {}) } : d));
    },
    async deleteDevice(id) {
      devices = devices.filter((d) => d.id !== id);
      packageUntil.delete(id);
    },
    async dailyStats(from, to) {
      const groups = new Map<string, StatRow>();
      for (const tx of transactions) {
        const at = Date.parse(tx.at);
        if (at < from.getTime() || at >= to.getTime()) continue;
        const day = dayKey(new Date(at));
        const key = `${day}|${tx.device_id}|${tx.method}`;
        const row = groups.get(key) ?? { day, device_id: tx.device_id, device_name: tx.device_name, method: tx.method, sessions: 0, prints: 0, revenue: 0 };
        if (tx.package !== EXTRA_COPY_PACKAGE) row.sessions += 1;
        row.prints += tx.prints;
        row.revenue += tx.method === 'qris' || tx.method === 'cash' ? tx.price : 0;
        groups.set(key, row);
      }
      return [...groups.values()];
    },
    async listTransactions(filter, offset, limit) {
      const rows = transactions.filter((tx) => {
        const at = Date.parse(tx.at);
        return (
          at >= filter.from.getTime() &&
          at < filter.to.getTime() &&
          (!filter.method || tx.method === filter.method) &&
          (!filter.deviceId || tx.device_id === filter.deviceId)
        );
      });
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    async listPayments(status, offset, limit) {
      const rows = payments.filter((row) =>
        status === 'all' ? true : status === 'orphan' ? row.status === 'paid' && !row.has_session : row.status === status,
      );
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    async listStaticQris(status, offset, limit) {
      const rows = transactions.filter(
        (tx) => tx.method === 'qris' && tx.payment_status === null && (status === 'all' || (tx.staff_confirmed !== false) === (status === 'confirmed')),
      );
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    async shareStates(codes) {
      return Object.fromEntries(codes.map((code) => [code, { status: 'pending' as const }]));
    },
    async voucherCounts() {
      const counts = { active: 0, used: 0, expired: 0 };
      for (const v of vouchers) counts[statusOf(v, Date.now())] += 1;
      return counts;
    },
    async listVouchers(filter, offset, limit) {
      const search = normalizeCode(filter.search);
      const rows = vouchers
        .filter((v) => (filter.status === 'all' || statusOf(v, Date.now()) === filter.status) && normalizeCode(v.code).includes(search))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    async createVouchers(rows) {
      const created_at = iso(Date.now());
      vouchers = [...rows.map((row) => ({ ...row, created_at, used_at: null, used_by_name: null })), ...vouchers];
    },
    async deleteVoucher(code) {
      vouchers = vouchers.filter((v) => v.code !== code);
    },
    watchVoucherUses(_onUse, onLive) {
      // The sample data never changes by itself.
      onLive(true);
      return () => undefined;
    },
    async recentVoucherUses(after) {
      const used = vouchers
        .filter((v): v is VoucherRow & { used_at: string } => v.used_at !== null && (after === null || v.used_at > after))
        .sort((a, b) => b.used_at.localeCompare(a.used_at));
      return used.slice(0, after ? 50 : 1).map(({ code, used_at, used_by_name }) => ({ code, used_at, used_by_name }));
    },
    async getOutlet() {
      return structuredClone(outlet);
    },
    async saveOutlet(config) {
      outlet = structuredClone(config);
    },
    async uploadWelcomeMedia(file) {
      // Kept in this browser only, like everything in the example; the address says whether it is a picture or a video.
      return `${URL.createObjectURL(file)}#${file.type.startsWith('video/') ? 'video' : 'image'}`;
    },
    async tidyWelcomeMedia() {
      // Nothing was uploaded anywhere.
    },
    async walletSummary() {
      const { dokuFee, platformFee, payoutDays } = shared.platform().wallet;
      // In the example every paid QRIS of a franchise that has used titip saldo went through the platform.
      const state = shared.wallet.state();
      const paid = state.books ? payments.filter((row) => row.status === 'paid') : [];
      const mine = shared.wallet.payouts();
      const sum = (status: PayoutRow['status']) => mine.filter((row) => row.status === status).reduce((total, row) => total + row.amount, 0);
      const gross = paid.reduce((total, row) => total + row.amount, 0);
      const last = mine.filter((row) => row.status !== 'rejected').map((row) => row.requested_at).sort().pop();
      return {
        enabled: state.on,
        blocked: state.blocked,
        agreed_at: state.agreedAt,
        doku_fee: dokuFee,
        platform_fee: platformFee,
        payout_days: payoutDays,
        transactions: paid.length,
        gross,
        fees_doku: paid.length * dokuFee,
        fees_platform: paid.length * platformFee,
        paid_out: sum('paid'),
        pending: sum('requested'),
        available: gross - paid.length * (dokuFee + platformFee) - sum('paid') - sum('requested'),
        next_request_at: last ? new Date(Date.parse(last) + payoutDays * DAY).toISOString() : null,
        bank: shared.wallet.bank(),
      };
    },
    async walletChoose(on) {
      if (on && shared.wallet.state().blocked) throw new Error('Titip saldo dihentikan oleh platform untuk franchise ini.');
      shared.wallet.choose(on);
    },
    async walletEntries(offset, limit) {
      const { dokuFee, platformFee } = shared.platform().wallet;
      const paid = shared.wallet.state().books ? payments.filter((row) => row.status === 'paid') : [];
      return {
        rows: paid.slice(offset, offset + limit).map((row) => ({ id: row.id, paid_at: row.paid_at, device_name: row.device_name, package_name: row.package_name, amount: row.amount, fee_doku: dokuFee, fee_platform: platformFee, partner_ref: row.partner_ref })),
        total: paid.length,
      };
    },
    async walletPayouts() {
      return structuredClone(shared.wallet.payouts()).sort((a, b) => b.requested_at.localeCompare(a.requested_at));
    },
    async walletSaveBank(account) {
      shared.wallet.saveBank({ ...account });
    },
    async walletRequest(amount) {
      const summary = await this.walletSummary();
      if (!summary.bank) throw new Error('Isi rekening tujuan dulu.');
      if (summary.pending > 0) throw new Error('Masih ada pengajuan yang belum ditransfer.');
      if (summary.next_request_at && Date.parse(summary.next_request_at) > Date.now()) throw new Error('Belum waktunya mengajukan pencairan lagi.');
      if (amount <= 0 || amount > summary.available) throw new Error('Jumlahnya harus lebih dari nol dan tidak melebihi saldo yang tersedia.');
      shared.wallet.request({ id: `demo-payout-${Date.now()}`, franchise_id: franchise.id, amount, status: 'requested', bank: summary.bank, requested_at: new Date().toISOString(), settled_at: null, note: null });
    },
  };
}
