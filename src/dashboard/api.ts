import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { completePlatform, DEFAULT_AI_MONTHLY_LIMIT, SUPABASE_KEY, SUPABASE_URL, type OutletConfig, type PlatformConfig, type SubscriptionState } from '../lib/cloud/shared';
import type { BoothPackages, PackageOrder, PlanOffer, SavedPlan, SavedPlans } from './packages';
import type { FrameLayout } from '../lib/receipt/custom';
import type { PayMethod } from '../lib/log';
import type { VoucherStatus } from '../lib/vouchers';
import type { StatRow } from './stats';

export interface Device {
  id: string;
  name: string;
  code: string;
  pin: string;
  pin_fails: number;
  /** Frame ids offered on this tablet, or null when the tablet decides for itself. */
  frames: string[] | null;
  active: boolean;
  status: {
    printer?: string;
    transport?: string;
    queued?: number;
    /** The printer's own name, as the tablet sees it. */
    device?: string;
    /** How a Bluetooth LE link carries data, in a few words. */
    link?: string;
    /** The last receipt sent: bytes, how long it took, and whether it went through. */
    print?: { at: number; bytes: number; ms: number; ok: boolean } | null;
    /** The latest prints that broke off, newest first. */
    problems?: { at: number; kind?: string; device?: string; progress: number | null; message: string; link?: string }[];
  };
  paired: boolean;
  paired_at: string | null;
  last_seen_at: string | null;
  /** When the tablet last saved its own settings (printer, session, PIN) here; null if it never has. */
  settings_at: string | null;
  created_at: string;
}

export interface Tx {
  id: string;
  device_id: string | null;
  device_name: string;
  at: string;
  session_no: number | null;
  frame: string | null;
  package: string | null;
  price: number;
  method: PayMethod;
  voucher_code: string | null;
  prints: number;
  /** Code of the guest's digital copies, when they were made. */
  share_code: string | null;
  /** false: cash or static QRIS accepted without the staff PIN, because the franchise switched confirmation off. */
  staff_confirmed: boolean;
  /** What the payment provider last said about the automatic QRIS payment behind this session; null when there is none. */
  payment_status: PaymentStatus | null;
}

/** What the guest's download page holds for one session, as the dashboard shows it. */
export interface ShareState {
  status: 'ready' | 'pending' | 'expired';
  /** A small picture of the photo, while it is still stored. */
  thumb?: string;
  /** The full photo, while it is still stored. */
  photo?: string;
}

export interface VoucherRow {
  code: string;
  label: string | null;
  created_at: string;
  expires_at: string | null;
  used_at: string | null;
  used_by_name: string | null;
}

export type PaymentStatus = 'pending' | 'paid' | 'expired' | 'failed';

/** Sessions paid with the shop's own QRIS picture: those staff confirmed with their PIN, and those started without. */
export type StaticQrisStatus = 'all' | 'confirmed' | 'unconfirmed';

/** One automatic QRIS charge, whether or not it was paid. */
export interface PaymentRow {
  id: string;
  device_name: string;
  package_name: string | null;
  amount: number;
  status: PaymentStatus;
  partner_ref: string;
  provider_ref: string | null;
  created_at: string;
  paid_at: string | null;
  /** Whether a finished session was recorded for this payment. */
  has_session: boolean;
}

/** Whether the server holds a key for the AI service, and what Google said about it when asked. The key itself never leaves the server. */
export interface AiStatus {
  has_key: boolean;
  model: string;
  image_size: string;
  /** false while the cloud storage for guest downloads is not set up; without it there is nowhere to keep the result. */
  storage: boolean;
  check?: { ok: boolean; message: string };
}

/**
 * The pictures on the guest page's style buttons, each the same sample photo drawn in that style. Addresses are public;
 * '' where there is none yet.
 */
export interface AiExamples {
  sample: string;
  styles: { id: string; label: string; example: string }[];
}

/** AI versions made this calendar month, over every franchise. */
export interface AiUsage {
  done: number;
  failed: number;
  /** Why the latest failed try failed, as the server recorded it. */
  last_error: string | null;
  franchises: { id: string; name: string; done: number }[];
}

export interface TxFilter {
  from: Date;
  /** Exclusive. */
  to: Date;
  method: PayMethod | '';
  deviceId: string;
}

/** A voucher being redeemed, as the page that lists them hears of it. */
export interface VoucherUse {
  code: string;
  used_at: string;
  used_by_name: string | null;
}

export interface VoucherFilter {
  status: VoucherStatus | 'all';
  search: string;
}

export interface Page<T> {
  rows: T[];
  total: number;
}

export type DevicePatch = Partial<Pick<Device, 'name' | 'active' | 'frames' | 'pin'>> & { unpair?: boolean };

export interface Franchise {
  id: string;
  name: string;
}

export type { SubscriptionState };

export interface FranchiseStatus extends Franchise {
  active: boolean;
  /** Last day the subscription covers (YYYY-MM-DD), or null for no end. */
  paid_until: string | null;
  grace_days: number;
  state: SubscriptionState;
  /** Today's date as the server counts it. */
  today: string;
  /** Each booth of this franchise runs on a package of its own; the dates above are then empty. */
  per_booth?: boolean;
  /** Titip saldo is on for this franchise, or it still has a wallet history: the Dompet menu shows. */
  wallet?: boolean;
}

/** Where a franchise wants its wallet paid out to. */
export interface BankAccount {
  bank: string;
  account_no: string;
  holder: string;
}

/** A franchise's wallet: what came in through the platform's QRIS, what went to fees, what was paid out and what is left. */
export interface WalletSummary {
  /** The franchise chose titip saldo: its automatic QRIS is paid into the platform's DOKU account. */
  enabled: boolean;
  /** The platform owner stopped titip saldo for this franchise; it cannot be chosen. */
  blocked: boolean;
  /** When the franchise last chose titip saldo, and with that agreed to the fees. */
  agreed_at: string | null;
  doku_fee: number;
  platform_fee: number;
  payout_days: number;
  transactions: number;
  gross: number;
  fees_doku: number;
  fees_platform: number;
  paid_out: number;
  /** Asked for, not yet transferred. */
  pending: number;
  available: number;
  /** From when the next payout may be asked for; null when it may be asked for now. */
  next_request_at: string | null;
  bank: BankAccount | null;
}

/** One QRIS payment that went into the wallet. */
export interface WalletEntry {
  id: string;
  paid_at: string | null;
  device_name: string;
  package_name: string | null;
  amount: number;
  fee_doku: number;
  fee_platform: number;
  partner_ref: string;
}

export type PayoutStatus = 'requested' | 'paid' | 'rejected';

export interface PayoutRow {
  id: string;
  franchise_id: string;
  /** Only in the platform owner's list. */
  franchise?: string;
  amount: number;
  status: PayoutStatus;
  bank: BankAccount;
  requested_at: string;
  settled_at: string | null;
  /** The note of whoever settled it: a transfer reference, or why it was turned down. */
  note: string | null;
  /** Only in the platform's list: the email of who marked it as transferred or turned it down. */
  settled_by?: string | null;
}

/** What the platform owner sees of every wallet. */
export interface PayoutBoard {
  requests: PayoutRow[];
  wallets: { id: string; name: string; enabled: boolean; blocked: boolean; available: number; pending: number; paid_out: number }[];
  /** The platform's own earnings from the fee per payment, so far. */
  platform_fees: number;
  doku_fees: number;
  /** Money of the franchises still in the platform's account: not yet paid out. */
  held: number;
}

/** One franchise as the platform owner sees it. */
export interface FranchiseRow extends Franchise {
  active: boolean;
  paid_until: string | null;
  note: string | null;
  state: SubscriptionState;
  created_at: string;
  devices: number;
  devices_online: number;
  last_seen_at: string | null;
  members: number;
  sessions_30d: number;
  revenue_30d: number;
  /** Guests of this franchise are offered an AI version of a photo. Only the platform owner can change it. */
  ai_enabled: boolean;
  /** Most AI versions this franchise may have made in a calendar month. */
  ai_monthly_limit: number;
  /** AI versions made this calendar month. */
  ai_month: number;
  /** The platform's own line at the bottom of this franchise's receipts is printed. On unless the platform owner switched it off. */
  receipt_line: boolean;
  /** Each booth runs on a package of its own, bought from Booth Saya; the franchise's date is not used. */
  per_booth: boolean;
  /** Titip saldo: the franchise chose to have its QRIS paid into the platform's DOKU account. */
  wallet_enabled: boolean;
  /** The platform owner stopped titip saldo for this franchise. */
  wallet_blocked: boolean;
  /** When the franchise last chose titip saldo, agreeing to the fees. */
  wallet_agreed_at: string | null;
  /** What the platform currently owes it. */
  wallet_available: number;
}

/** One franchise as an admin grup sees it in its list: how it is doing, without what only the platform owner manages. */
export type GroupFranchiseRow = Pick<
  FranchiseRow,
  'id' | 'name' | 'active' | 'paid_until' | 'state' | 'created_at' | 'devices' | 'devices_online' | 'last_seen_at' | 'sessions_30d' | 'revenue_30d'
>;

/** What an admin grup has besides the pages of each franchise it watches. */
export interface GroupApi {
  listFranchises(): Promise<{ today: string; graceDays: number; franchises: GroupFranchiseRow[] }>;
  getPlatform(): Promise<PlatformConfig>;
}

export interface MemberRow {
  user_id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  must_change_password: boolean;
}

/** An admin grup's account, with the ids of the franchises it watches. */
export interface GroupRow extends MemberRow {
  franchises: string[];
}

/** What the payment setup page shows of a franchise's DOKU keys: never the secret parts. */
export interface DokuState {
  /** false while the platform owner has not set the master key that seals saved keys. */
  can_save: boolean;
  /** saved: this franchise's own keys · server: keys kept in the server's settings · none · unreadable: saved but cannot be opened. */
  source: 'saved' | 'server' | 'none' | 'unreadable';
  doku: { clientId: string; merchantId: string; terminalId: string; postalCode: string; sandbox: boolean; publicKeyPem: string };
  has_keys: boolean;
  /** The platform's own DOKU account is set up, so titip saldo can take payments. */
  platform_ready: boolean;
  /** The address to enter at DOKU as Notification URL. */
  notify_url: string;
  updated_at: string | null;
}

export interface DokuFields {
  client_id: string;
  merchant_id: string;
  terminal_id: string;
  postal_code: string;
  sandbox: boolean;
  /** Empty keeps the one already saved. */
  secret_key: string;
  private_key_pem: string;
  public_key_pem: string;
}

/** A franchise's own frame design. `image` is left out of lists; it is large. */
export interface CustomFrameRow {
  id: string;
  name: string;
  blurb: string;
  layout: FrameLayout;
  thumb: string;
  active: boolean;
  updated_at: string;
}

export interface CustomFrameInput {
  /** null creates a new frame. */
  id: string | null;
  name: string;
  blurb: string;
  layout: FrameLayout;
  /** Left out when the picture itself did not change. */
  image?: string;
  thumb?: string;
  active: boolean;
}

/** Who is signed in, and what they may open. */
export interface Account {
  email: string;
  superadmin: boolean;
  /** Finance staff: sees and settles payout requests, and nothing of any franchise's dashboard. */
  finance: boolean;
  /** Admin grup: watches the franchises the platform owner picked for it, and changes nothing there. */
  group: boolean;
  /** The franchise this account administers; null for the platform owner, finance staff and an admin grup. */
  franchise: Franchise | null;
  mustChangePassword: boolean;
}

/**
 * Everything the dashboard asks of its data source for ONE franchise, so that a
 * sample data set can stand in for Supabase.
 */
export interface OwnerApi {
  demo: boolean;
  email: string;
  /** The platform owner, looking at this franchise. */
  superadmin: boolean;
  /** An admin grup looking at this franchise: everything is shown, and nothing can be changed. */
  readOnly: boolean;
  franchise: Franchise;
  signOut(): Promise<void>;
  changePassword(password: string): Promise<void>;
  status(): Promise<FranchiseStatus>;
  getPlatform(): Promise<PlatformConfig>;
  dokuGet(): Promise<DokuState>;
  dokuSave(fields: DokuFields): Promise<void>;
  dokuTest(): Promise<{ ok: boolean; sure?: boolean; message: string }>;
  dokuClear(): Promise<void>;
  listFrames(): Promise<CustomFrameRow[]>;
  /** The full-size picture of one frame, for editing it. */
  frameImage(id: string): Promise<string>;
  saveFrame(frame: CustomFrameInput): Promise<void>;
  deleteFrame(id: string): Promise<void>;
  listDevices(): Promise<Device[]>;
  /** Whether this franchise's booths run on packages of their own, and until when each one's runs. null where the server does not know packages yet. */
  boothPackages(): Promise<BoothPackages | null>;
  /** The packages on offer today, at today's prices. */
  listPlans(): Promise<PlanOffer>;
  /** Opens an order for one booth and one package; the price is the server's. */
  beginPackage(deviceId: string, planId: string): Promise<PackageOrder>;
  /** Makes the order's QRIS (or hands back the one it has). */
  payPackage(orderId: string): Promise<PackageOrder>;
  packageStatus(orderId: string): Promise<PackageOrder>;
  /** The payment a booth still has under way, or one that was paid after its window was closed; null when there is none. */
  resumePackage(deviceId: string): Promise<PackageOrder | null>;
  createDevice(name: string): Promise<void>;
  updateDevice(id: string, patch: DevicePatch): Promise<void>;
  deleteDevice(id: string): Promise<void>;
  dailyStats(from: Date, to: Date): Promise<StatRow[]>;
  listTransactions(filter: TxFilter, offset: number, limit: number): Promise<Page<Tx>>;
  /** The download state of several sessions at once, keyed by share code. */
  shareStates(codes: string[]): Promise<Record<string, ShareState>>;
  listPayments(status: PaymentStatus | 'all' | 'orphan', offset: number, limit: number): Promise<Page<PaymentRow>>;
  /** Sessions paid with the shop's own QRIS picture (static QRIS), newest first. No payment provider is behind them. */
  listStaticQris(status: StaticQrisStatus, offset: number, limit: number): Promise<Page<Tx>>;
  voucherCounts(): Promise<Record<VoucherStatus, number>>;
  listVouchers(filter: VoucherFilter, offset: number, limit: number): Promise<Page<VoucherRow>>;
  createVouchers(rows: { code: string; label: string | null; expires_at: string | null }[]): Promise<void>;
  deleteVoucher(code: string): Promise<void>;
  /**
   * Vouchers used after `after` (a time the server gave earlier), newest first. With null, only
   * the most recent use, if any, as the point to watch from.
   */
  recentVoucherUses(after: string | null): Promise<VoucherUse[]>;
  /**
   * Hears of vouchers being used as it happens (Supabase Realtime). `onLive` says whether the
   * connection is up; it turns true again after a dropped connection is back. Returns the stop.
   */
  watchVoucherUses(onUse: (use: VoucherUse) => void, onLive: (live: boolean) => void): () => void;
  getOutlet(): Promise<unknown>;
  /** Refuses a welcome screen whose picture or video is no longer there (removed from another page meanwhile). */
  saveOutlet(config: OutletConfig): Promise<void>;
  /**
   * Puts a picture, GIF or video for the welcome screen where every tablet can fetch it; returns its public address.
   * `replacing`: the file it takes the place of, removed at once when it was uploaded on this page and never saved.
   */
  uploadWelcomeMedia(file: File, replacing?: string): Promise<string>;
  /**
   * Removes the franchise's welcome screen files nothing uses: those uploaded on this page, `replaced` (the one the
   * saved settings had before), and any other more than an hour old by the server's clock. Never `keep`, nor the file
   * the saved settings use at that moment (another tab or admin may have saved since this page loaded).
   */
  tidyWelcomeMedia(keep: string, replaced?: string): Promise<void>;
  walletSummary(): Promise<WalletSummary>;
  /** The franchise's own choice: QRIS through the platform's account (agreeing to the fees), or not any more. */
  walletChoose(on: boolean): Promise<void>;
  walletEntries(offset: number, limit: number): Promise<Page<WalletEntry>>;
  walletPayouts(): Promise<PayoutRow[]>;
  walletSaveBank(account: BankAccount): Promise<void>;
  /** Asks the platform owner to pay out this much. */
  walletRequest(amount: number): Promise<void>;
}

/** Settling payouts: all that finance staff can do, and part of what the platform owner can. */
export interface PayoutApi {
  payoutBoard(): Promise<PayoutBoard>;
  /** Marks a payout request as transferred (paid) or turned down, with a note for the franchise. */
  settlePayout(id: string, paid: boolean, note: string): Promise<void>;
}

/** What only the platform owner can do: franchises, their subscriptions and admin accounts, platform settings. */
export interface AdminApi extends PayoutApi {
  demo: boolean;
  listFranchises(): Promise<{ today: string; graceDays: number; franchises: FranchiseRow[] }>;
  /** Creates (id null) or changes a franchise; returns its id. */
  saveFranchise(input: { id: string | null; name: string; active: boolean; paid_until: string | null; note: string }): Promise<string>;
  deleteFranchise(id: string): Promise<void>;
  listMembers(franchiseId: string): Promise<MemberRow[]>;
  addMember(franchiseId: string, email: string, password: string): Promise<void>;
  setMemberPassword(userId: string, password: string): Promise<void>;
  removeMember(userId: string): Promise<void>;
  getPlatform(): Promise<PlatformConfig>;
  savePlatform(config: PlatformConfig): Promise<void>;
  /** Shows or hides the platform's line at the bottom of one franchise's receipts. */
  setFranchiseReceiptLine(id: string, shown: boolean): Promise<void>;
  /** Puts one franchise on packages per booth, or back on its own subscription date. */
  setFranchisePerBooth(id: string, on: boolean): Promise<void>;
  /** The packages booths can buy, as kept: with promo prices and the ones switched off. */
  getPlans(): Promise<SavedPlans>;
  savePlans(plans: SavedPlan[], promoUntil: string | null): Promise<void>;
  /** Lets one franchise choose titip saldo, or stops it there (which also switches it off). */
  allowFranchiseWallet(id: string, allowed: boolean): Promise<void>;
  /** Admin grup: accounts that watch the franchises picked for them. Returns the new account's id. */
  listGroups(): Promise<GroupRow[]>;
  addGroup(email: string, password: string): Promise<string>;
  /** Replaces the franchises one admin grup watches. */
  setGroupFranchises(userId: string, franchiseIds: string[]): Promise<void>;
  setGroupPassword(userId: string, password: string): Promise<void>;
  removeGroup(userId: string): Promise<void>;
  /** Finance staff: accounts that only open the payouts page. */
  listFinance(): Promise<MemberRow[]>;
  addFinance(email: string, password: string): Promise<void>;
  setFinancePassword(userId: string, password: string): Promise<void>;
  removeFinance(userId: string): Promise<void>;
  /** Switches the AI version of a photo on or off for one franchise, and sets its monthly limit. */
  setFranchiseAi(id: string, enabled: boolean, monthlyLimit: number): Promise<void>;
  /** With `check`, Google is also asked whether it accepts the key (free; no picture is made). */
  aiStatus(check: boolean): Promise<AiStatus>;
  aiUsage(): Promise<AiUsage>;
  /** The styles guests choose from, with the example kept for each and the sample photo they were drawn from. */
  aiExamples(): Promise<AiExamples>;
  /** One picture drawn with the platform's key: with no style, a made-up sample photo; with a style, `photo` redrawn in it. */
  aiDrawExample(style: string | null, photo: Blob | null): Promise<Blob>;
  /** Keeps a picture where every guest page can load it, as the example of `style` ('sample': the sample photo). Returns its address. */
  aiSaveExample(style: string, picture: Blob): Promise<string>;
  aiClearExample(style: string): Promise<void>;
}

/**
 * What the first admin of a new franchise starts with, unless the platform owner types another: the owner wanted
 * it easy to hand over (2026-12-09). Like every handed-over password it must be replaced at first sign-in, and it
 * cannot be chosen as the new one.
 */
export const FIRST_PASSWORD = '12345678';

/** A password for handing over to a new admin: easy to read out, and replaced at first sign-in. */
export const newTempPassword = () => `${randomString(CODE_ALPHABET, 4)}-${randomString(CODE_ALPHABET, 4)}-${randomString('23456789', 3)}`.toLowerCase();

/** Letters and digits that survive being read aloud or copied by hand (no I/1, O/0). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomString(alphabet: string, length: number): string {
  let out = '';
  // Bytes past the last whole multiple of the alphabet are skipped, so every character is equally likely.
  const limit = 256 - (256 % alphabet.length);
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < limit && out.length < length) out += alphabet[byte % alphabet.length];
    }
  }
  return out;
}

export const newDeviceCode = () => randomString(CODE_ALPHABET, 6);
export const newDevicePin = () => randomString('0123456789', 6);

let client: SupabaseClient | null = null;

export function getClient(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY);
  return client;
}

function unwrap<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

const DEVICE_COLUMNS = 'id,name,code,pin,pin_fails,frames,active,status,token_hash,paired_at,last_seen_at,settings_at,created_at';

/** What the dashboard says when the thing asked for no longer exists, e.g. a franchise that was deleted. */
export const NOT_FOUND = 'Data itu tidak ditemukan.';

/** What the dashboard says when the account may not see or do what it asked for, e.g. a franchise that is no longer its to watch. */
export const FORBIDDEN = 'Akun ini tidak punya izin untuk itu.';

const FUNCTION_ERRORS: Record<string, string> = {
  'signed-out': 'Sesi masuk sudah habis. Masuk lagi.',
  forbidden: FORBIDDEN,
  'not-found': NOT_FOUND,
  'email-taken': 'Email itu sudah dipakai akun lain.',
  'bad-request': 'Permintaan tidak lengkap.',
  server: 'Server sedang bermasalah. Coba lagi.',
  // Titip saldo.
  'no-bank': 'Isi rekening tujuan dulu.',
  pending: 'Masih ada pengajuan yang belum ditransfer.',
  'too-soon': 'Belum waktunya mengajukan pencairan lagi.',
  amount: 'Jumlahnya harus lebih dari nol dan tidak melebihi saldo yang tersedia.',
  blocked: 'Titip saldo dihentikan oleh platform untuk franchise ini.',
  // Paket langganan booth.
  'not-per-booth': 'Franchise ini tidak memakai paket per booth.',
  'no-plan': 'Paket itu sudah tidak tersedia. Pilih paket lagi.',
  'too-many': 'Terlalu banyak pesanan dalam waktu singkat. Coba lagi beberapa menit lagi.',
  suspended: 'Franchise ini sedang dihentikan oleh pemilik platform.',
  'not-configured': 'Akun DOKU platform belum siap menerima pembayaran paket. Hubungi pemilik platform.',
  provider: 'DOKU tidak bisa membuat kode QRIS sekarang. Coba lagi sebentar lagi.',
  // Edit foto AI.
  'no-key': 'API key Gemini belum diisi di server, atau ditolak Google.',
  refused: 'Layanan AI menolak menggambar ini. Coba sekali lagi, atau pakai foto contoh lain.',
  failed: 'Layanan AI sedang gagal menggambar. Coba lagi sebentar lagi.',
};

/** Calls an Edge Function as the signed-in account. A refusal comes back as an Error with a readable message. */
async function callFunction<T>(db: SupabaseClient, name: string, body: Record<string, unknown>): Promise<T> {
  const { data } = await db.auth.getSession();
  const response = await fetch(`${SUPABASE_URL}/functions/v1/${name}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${data.session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reply = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
  if (response.status === 404) throw new Error('Fungsi server belum dipasang (supabase functions deploy).');
  if (reply.error) throw new Error(reply.message ?? FUNCTION_ERRORS[reply.error] ?? `Ditolak: ${reply.error}`);
  if (!response.ok) throw new Error(FUNCTION_ERRORS.server);
  return reply as T;
}

/** A database function's answer; one that reports {error} is turned into an Error. */
function checked<T>(result: { data: unknown; error: { message: string } | null }): T {
  const data = unwrap(result) as { error?: string } | null;
  if (data && typeof data === 'object' && typeof data.error === 'string') throw new Error(FUNCTION_ERRORS[data.error] ?? `Ditolak: ${data.error}`);
  return data as T;
}

/** Asks the database who the signed-in account is. */
export async function loadAccount(db: SupabaseClient, email: string): Promise<Account> {
  const me = checked<{ superadmin?: boolean; finance?: boolean; group?: boolean; must_change_password?: boolean; franchise?: Franchise | null }>(await db.rpc('whoami'));
  return {
    email,
    superadmin: me.superadmin === true,
    finance: me.finance === true,
    group: me.group === true,
    franchise: me.franchise ?? null,
    mustChangePassword: me.must_change_password === true,
  };
}

/** Sets the password of the signed-in account and notes that it is no longer the one handed over. */
export async function changeOwnPassword(db: SupabaseClient, password: string): Promise<void> {
  // Every new franchise admin starts with it, so it is nobody's own password.
  if (password === FIRST_PASSWORD) throw new Error(`${FIRST_PASSWORD} adalah password awal yang diketahui banyak orang. Pilih password lain.`);
  const { error } = await db.auth.updateUser({ password });
  if (error) {
    // Supabase answers in English; these two are the ones a person can do something about.
    if (error.code === 'same_password' || /different from the old/i.test(error.message)) {
      throw new Error('Password baru harus berbeda dari password yang sekarang.');
    }
    if (error.code === 'weak_password' || /weak|easy to guess/i.test(error.message)) {
      throw new Error('Password itu terlalu mudah ditebak. Pilih yang lebih panjang atau campur huruf dan angka.');
    }
    throw new Error(error.message);
  }
  unwrap(await db.rpc('password_changed'));
}

async function readPlatform(db: SupabaseClient): Promise<PlatformConfig> {
  const row = unwrap(await db.from('platform').select('config').eq('id', 1).maybeSingle()) as { config: unknown } | null;
  return completePlatform(row?.config);
}

/** The public bucket (Supabase Storage) for files every tablet or guest may fetch: welcome screens, AI style examples. */
export const MEDIA_BUCKET = 'media';
const welcomeFolder = (franchiseId: string) => `welcome/${franchiseId}`;
/** Where the AI style examples are kept: `<style>-<random>.<ext>`, a new name for each version. */
const AI_FOLDER = 'ai-styles';
const MEDIA_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

/** Bytes as base64, for a picture sent inside a JSON request. */
async function base64Of(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function blobOf(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Removes every file in a folder of the public bucket; one left behind only takes a little room. */
async function emptyFolder(db: SupabaseClient, folder: string): Promise<void> {
  try {
    const { data } = await db.storage.from(MEDIA_BUCKET).list(folder, { limit: 1000 });
    const files = (data ?? []).filter((file) => file.id).map((file) => `${folder}/${file.name}`);
    if (files.length > 0) await db.storage.from(MEDIA_BUCKET).remove(files);
  } catch {
    // Tidying is no reason to fail what was asked.
  }
}

/** Removes the files of one style's example other than `keep`. One left behind only takes a little room. */
async function removeOtherExamples(db: SupabaseClient, style: string, keep: string): Promise<void> {
  try {
    const { data } = await db.storage.from(MEDIA_BUCKET).list(AI_FOLDER, { limit: 1000 });
    const own = new RegExp(`^${style.replace(/[^a-z0-9-]/g, '')}-[0-9a-f-]{36}\\.[a-z0-9]+$`);
    const others = (data ?? []).filter((file) => file.id && file.name !== keep && own.test(file.name)).map((file) => `${AI_FOLDER}/${file.name}`);
    if (others.length > 0) await db.storage.from(MEDIA_BUCKET).remove(others);
  } catch {
    // Tidying is no reason to fail what was asked.
  }
}

/** Supabase Storage answers in English; the ones a person can act on, in their words. */
function storageProblem(message: string): string {
  if (/exceeded the maximum allowed size|payload too large|too large/i.test(message)) return 'File terlalu besar untuk diunggah.';
  if (/mime type|not supported/i.test(message)) return 'Jenis file ini tidak bisa dipakai.';
  if (/bucket not found/i.test(message)) return 'Tempat penyimpanan file belum disiapkan di server. Hubungi pemilik platform.';
  if (/row-level security|unauthorized|not allowed/i.test(message)) {
    return 'File tidak bisa disimpan: akun ini tidak boleh mengubah franchise ini, atau sudah ada 8 file latar yang baru saja dicoba. File coba-coba yang tidak dipakai dibuang sendiri setelah satu jam; coba lagi nanti.';
  }
  return message;
}

const WELCOME_FILE_GONE = 'File latar yang dipilih sudah tidak ada di server (mungkin dihapus dari halaman lain). Pilih file lagi, lalu simpan.';

/** What an admin grup is told when a page still tries to change something. */
export const READ_ONLY = 'Admin grup hanya bisa melihat. Perubahan dilakukan oleh admin franchise itu atau pemilik platform.';

const CHANGES = [
  'dokuSave', 'dokuTest', 'dokuClear', 'saveFrame', 'deleteFrame', 'createDevice', 'updateDevice', 'deleteDevice',
  'createVouchers', 'deleteVoucher', 'saveOutlet', 'uploadWelcomeMedia', 'tidyWelcomeMedia', 'walletChoose', 'walletSaveBank', 'walletRequest',
  'beginPackage', 'payPackage',
] as const satisfies readonly (keyof OwnerApi)[];

/**
 * A franchise as an admin grup may see it: every call that would change something refuses at once,
 * with a sentence that says why. The server refuses them as well; this only spares the round trip.
 */
export function watchOnly(api: OwnerApi): OwnerApi {
  const refuse = async () => {
    throw new Error(READ_ONLY);
  };
  return { ...api, readOnly: true, ...Object.fromEntries(CHANGES.map((name) => [name, refuse])) };
}

export function createSupabaseApi(db: SupabaseClient, account: Account, franchise: Franchise): OwnerApi {
  const fid = franchise.id;
  // Welcome screen files uploaded on this page and not saved: only this page knows that nothing uses them.
  const uploadedHere = new Set<string>();
  /** Where a public address of this franchise's welcome files is inside the bucket; '' for any other address. */
  const pathIn = (address: string) => {
    const marker = `/${MEDIA_BUCKET}/${welcomeFolder(fid)}/`;
    const at = address.indexOf(marker);
    const name = at < 0 ? '' : address.slice(at + marker.length).split(/[?#]/)[0];
    return name && !name.includes('/') ? `${welcomeFolder(fid)}/${name}` : '';
  };
  /** The welcome file the franchise's saved settings use right now, read afresh; null when that cannot be read. */
  const savedWelcomeFile = async (): Promise<string | null> => {
    try {
      const { data, error } = await db.from('franchises').select('config').eq('id', fid).maybeSingle();
      if (error) return null;
      const welcome = (data as { config?: { welcome?: { media?: unknown } } } | null)?.config?.welcome;
      return pathIn(typeof welcome?.media === 'string' ? welcome.media : '');
    } catch {
      return null;
    }
  };
  /** Whether a file of the welcome folder is still there; true when the folder cannot be read (nothing is refused for that). */
  const welcomeFileThere = async (path: string): Promise<boolean> => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    try {
      const { data, error } = await db.storage.from(MEDIA_BUCKET).list(welcomeFolder(fid), { limit: 100, search: name });
      return error || !data ? true : data.some((file) => file.name === name);
    } catch {
      return true;
    }
  };
  /** Now by the database's clock, so that a computer whose clock is off does not misjudge a file's age; its own if the server cannot say. */
  const serverNow = async (): Promise<number> => {
    try {
      const { data, error } = await db.rpc('server_now');
      const at = !error && typeof data === 'string' ? Date.parse(data) : NaN;
      return Number.isFinite(at) ? at : Date.now();
    } catch {
      return Date.now();
    }
  };
  /**
   * Removes the welcome files nothing uses: this page's tries, `before`, and any other more than an hour old by the
   * server's clock. Never `kept`, nor the file the saved settings use at this moment. Returns how many went.
   */
  const removeUnused = async (kept: string, before: string): Promise<number> => {
    const folder = welcomeFolder(fid);
    try {
      const [saved, now, listing] = await Promise.all([savedWelcomeFile(), serverNow(), db.storage.from(MEDIA_BUCKET).list(folder, { limit: 100 })]);
      // Without knowing which file the saved settings use now, nothing is removed.
      if (saved === null || listing.error || !listing.data) return 0;
      // Anything else may be another admin's try that is about to be saved: only once it is an hour old.
      const old = now - 60 * 60_000;
      const unused = listing.data
        .filter((file) => file.id)
        .map((file) => ({ path: `${folder}/${file.name}`, made: Date.parse(file.created_at ?? '') }))
        .filter(({ path, made }) => path !== kept && path !== saved && (uploadedHere.has(path) || path === before || made < old))
        .map(({ path }) => path);
      if (unused.length === 0) return 0;
      const { error } = await db.storage.from(MEDIA_BUCKET).remove(unused);
      if (error) return 0;
      for (const path of unused) uploadedHere.delete(path);
      return unused.length;
    } catch {
      return 0;
    }
  };
  // An admin grup reads; the platform owner and the franchise's own admin also change.
  const watching = account.group && !account.superadmin;
  const api: OwnerApi = {
    demo: false,
    email: account.email,
    superadmin: account.superadmin,
    readOnly: false,
    franchise,
    async signOut() {
      await db.auth.signOut();
    },
    async changePassword(password) {
      await changeOwnPassword(db, password);
    },
    async status() {
      return checked<FranchiseStatus>(await db.rpc('franchise_status', { p_franchise: fid }));
    },
    getPlatform: () => readPlatform(db),
    dokuGet: () => callFunction<DokuState>(db, 'doku-setup', { action: 'get', franchise_id: fid }),
    async dokuSave(fields) {
      await callFunction(db, 'doku-setup', { action: 'save', franchise_id: fid, ...fields });
    },
    dokuTest: () => callFunction<{ ok: boolean; sure?: boolean; message: string }>(db, 'doku-setup', { action: 'test', franchise_id: fid }),
    async dokuClear() {
      await callFunction(db, 'doku-setup', { action: 'clear', franchise_id: fid });
    },
    async listFrames() {
      return unwrap(await db.from('frames').select('id,name,blurb,layout,thumb,active,updated_at').eq('franchise_id', fid).order('created_at')) as CustomFrameRow[];
    },
    async frameImage(id) {
      const row = unwrap(await db.from('frames').select('image').eq('franchise_id', fid).eq('id', id).maybeSingle()) as { image: string } | null;
      if (!row) throw new Error(FUNCTION_ERRORS['not-found']);
      return row.image;
    },
    async saveFrame(frame) {
      const { id, ...columns } = frame;
      if (id === null) {
        unwrap(await db.from('frames').insert({ ...columns, franchise_id: fid }).select('id'));
      } else {
        unwrap(await db.from('frames').update(columns).eq('franchise_id', fid).eq('id', id).select('id'));
      }
    },
    async deleteFrame(id) {
      unwrap(await db.from('frames').delete().eq('franchise_id', fid).eq('id', id).select('id'));
    },
    async listDevices() {
      if (watching) {
        // Without the code and PIN that pair a tablet: those are not for someone who only watches.
        const reply = checked<{ devices: Omit<Device, 'code' | 'pin' | 'pin_fails'>[] }>(await db.rpc('view_devices', { p_franchise: fid }));
        return reply.devices.map((device) => ({ ...device, status: device.status ?? {}, code: '', pin: '', pin_fails: 0 }));
      }
      const rows = unwrap(await db.from('devices').select(DEVICE_COLUMNS).eq('franchise_id', fid).order('created_at'));
      return (rows as (Omit<Device, 'paired'> & { token_hash: string | null })[]).map(({ token_hash, ...device }) => ({
        ...device,
        status: device.status ?? {},
        paired: token_hash !== null,
      }));
    },
    async boothPackages() {
      // A server that has not been given packages yet simply has none to show.
      const reply = await db.rpc('sub_overview', { p_franchise: fid });
      const data = reply.data as (BoothPackages & { error?: string }) | null;
      return reply.error || !data || data.error
        ? null
        : { per_booth: data.per_booth === true, until: data.until ?? {}, now: data.now, open: Array.isArray(data.open) ? data.open : [] };
    },
    async listPlans() {
      return checked<PlanOffer>(await db.rpc('sub_plans'));
    },
    async beginPackage(deviceId, planId) {
      return checked<PackageOrder>(await db.rpc('sub_begin', { p_device: deviceId, p_plan: planId }));
    },
    payPackage: (orderId) => callFunction<PackageOrder>(db, 'subscription', { action: 'pay', order_id: orderId }),
    packageStatus: (orderId) => callFunction<PackageOrder>(db, 'subscription', { action: 'status', order_id: orderId }),
    async resumePackage(deviceId) {
      const reply = await callFunction<PackageOrder | { status: 'none' }>(db, 'subscription', { action: 'resume', device_id: deviceId });
      return reply.status === 'none' ? null : reply;
    },
    async createDevice(name) {
      // The code and PIN are made by the database.
      unwrap(await db.from('devices').insert({ franchise_id: fid, name }).select('id'));
    },
    async updateDevice(id, patch) {
      const { unpair, ...columns } = patch;
      const change: Record<string, unknown> = { ...columns };
      // A new PIN also lifts the lock that ten wrong attempts put on the device.
      if (columns.pin !== undefined) change.pin_fails = 0;
      if (Object.keys(change).length > 0) unwrap(await db.from('devices').update(change).eq('franchise_id', fid).eq('id', id).select('id'));
      if (unpair) checked(await db.rpc('device_unpair', { p_device: id }));
    },
    async deleteDevice(id) {
      unwrap(await db.from('devices').delete().eq('franchise_id', fid).eq('id', id).select('id'));
    },
    async dailyStats(from, to) {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Jakarta';
      return unwrap(await db.rpc('stats_daily', { p_from: from.toISOString(), p_to: to.toISOString(), p_tz: zone, p_franchise: fid })) as StatRow[];
    },
    async listTransactions(filter, offset, limit) {
      let query = db
        .from('transactions')
        .select('id,device_id,device_name,at,session_no,frame,package,price,method,voucher_code,prints,share_code,staff_confirmed,payments(status)', {
          count: 'exact',
        })
        .eq('franchise_id', fid)
        .gte('at', filter.from.toISOString())
        .lt('at', filter.to.toISOString());
      if (filter.method) query = query.eq('method', filter.method);
      if (filter.deviceId) query = query.eq('device_id', filter.deviceId);
      const result = await query.order('at', { ascending: false }).range(offset, offset + limit - 1);
      type Linked = { status: PaymentStatus } | { status: PaymentStatus }[] | null;
      const rows = unwrap(result) as unknown as (Omit<Tx, 'payment_status'> & { payments: Linked })[];
      return {
        rows: rows.map(({ payments, ...row }) => ({ ...row, payment_status: (Array.isArray(payments) ? payments[0]?.status : payments?.status) ?? null })),
        total: result.count ?? 0,
      };
    },
    async listPayments(status, offset, limit) {
      // 'orphan': money that arrived for a session that was never recorded.
      const columns = 'id,device_name,package_name,amount,status,partner_ref,provider_ref,created_at,paid_at';
      let query =
        status === 'orphan'
          ? db.from('payments').select(`${columns},transactions!left(id)`, { count: 'exact' }).eq('status', 'paid').is('transactions', null)
          : db.from('payments').select(`${columns},transactions(id)`, { count: 'exact' });
      query = query.eq('franchise_id', fid);
      if (status !== 'all' && status !== 'orphan') query = query.eq('status', status);
      const result = await query.order('created_at', { ascending: false }).range(offset, offset + limit - 1);
      const rows = unwrap(result) as unknown as (Omit<PaymentRow, 'has_session'> & { transactions: unknown })[];
      return {
        rows: rows.map(({ transactions, ...row }) => ({
          ...row,
          has_session: Array.isArray(transactions) ? transactions.length > 0 : transactions !== null && transactions !== undefined,
        })),
        total: result.count ?? 0,
      };
    },
    async listStaticQris(status, offset, limit) {
      // A QRIS session with no automatic payment linked: paid with the QR picture, as staff saw it.
      let query = db
        .from('transactions')
        .select('id,device_id,device_name,at,session_no,frame,package,price,method,voucher_code,prints,share_code,staff_confirmed', { count: 'exact' })
        .eq('franchise_id', fid)
        .eq('method', 'qris')
        .is('payment_id', null);
      if (status !== 'all') query = query.eq('staff_confirmed', status === 'confirmed');
      const result = await query.order('at', { ascending: false }).range(offset, offset + limit - 1);
      const rows = unwrap(result) as unknown as Omit<Tx, 'payment_status'>[];
      return { rows: rows.map((row) => ({ ...row, payment_status: null })), total: result.count ?? 0 };
    },
    async shareStates(codes) {
      if (codes.length === 0) return {};
      const response = await fetch(`${SUPABASE_URL}/functions/v1/share-get`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ codes }),
      });
      const answer = (await response.json().catch(() => ({}))) as {
        shares?: { code: string; status: ShareState['status']; files?: { thumb?: { view: string }; photo?: { view: string } } }[];
      };
      const states: Record<string, ShareState> = {};
      for (const share of answer.shares ?? []) {
        states[share.code] = { status: share.status, thumb: share.files?.thumb?.view ?? share.files?.photo?.view, photo: share.files?.photo?.view };
      }
      return states;
    },
    async voucherCounts() {
      return unwrap(await db.rpc('voucher_counts', { p_franchise: fid })) as Record<VoucherStatus, number>;
    },
    async listVouchers(filter, offset, limit) {
      const now = new Date().toISOString();
      let query = db.from('vouchers').select('code,label,created_at,expires_at,used_at,used_by_name', { count: 'exact' }).eq('franchise_id', fid);
      if (filter.status === 'used') query = query.not('used_at', 'is', null);
      if (filter.status === 'active') query = query.is('used_at', null).or(`expires_at.is.null,expires_at.gt.${now}`);
      if (filter.status === 'expired') query = query.is('used_at', null).lte('expires_at', now);
      const search = filter.search.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (search) query = query.like('norm', `%${search}%`);
      const result = await query.order('created_at', { ascending: false }).order('code').range(offset, offset + limit - 1);
      return { rows: unwrap(result) as VoucherRow[], total: result.count ?? 0 };
    },
    async createVouchers(rows) {
      unwrap(await db.from('vouchers').insert(rows.map((row) => ({ ...row, franchise_id: fid }))).select('code'));
    },
    async recentVoucherUses(after) {
      let query = db.from('vouchers').select('code,used_at,used_by_name').eq('franchise_id', fid).not('used_at', 'is', null);
      if (after) query = query.gt('used_at', after);
      return unwrap(await query.order('used_at', { ascending: false }).limit(after ? 50 : 1)) as VoucherUse[];
    },
    watchVoucherUses(onUse, onLive) {
      // Only UPDATE: a voucher is updated when, and only when, a booth redeems it. DELETE news is not
      // filtered by the access rules, so it is never asked for.
      const channel = db
        .channel(`vouchers:${fid}:${crypto.randomUUID()}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'vouchers', filter: `franchise_id=eq.${fid}` }, (payload) => {
          const row = payload.new as Partial<VoucherRow>;
          if (typeof row.code === 'string' && typeof row.used_at === 'string') {
            onUse({ code: row.code, used_at: row.used_at, used_by_name: row.used_by_name ?? null });
          }
        })
        .subscribe((status) => onLive(status === 'SUBSCRIBED'));
      return () => void db.removeChannel(channel);
    },
    async deleteVoucher(code) {
      unwrap(await db.from('vouchers').delete().eq('franchise_id', fid).eq('code', code).select('code'));
    },
    async getOutlet() {
      const row = unwrap(await db.from('franchises').select('config').eq('id', fid).maybeSingle()) as { config: unknown } | null;
      return row?.config ?? {};
    },
    async saveOutlet(config) {
      let next = config;
      const media = pathIn(config.welcome.media);
      if (media && !(await welcomeFileThere(media))) {
        // Picked on this page and gone meanwhile: tablets would show nothing where the picture or video should be.
        const shown = config.welcome.background === 'image' || config.welcome.background === 'video';
        if (shown && media !== (await savedWelcomeFile())) throw new Error(WELCOME_FILE_GONE);
        // Kept only for going back to it, or the saved file itself removed (in Supabase, say): saved without it, so
        // tablets show the theme until a new file is picked. A price change is never held up by it.
        next = { ...config, welcome: { ...config.welcome, media: '' } };
      }
      checked(await db.rpc('save_outlet', { p_franchise: fid, p_config: next }));
    },
    async uploadWelcomeMedia(file, replacing = '') {
      // A new name for every file, so tablets and browsers may keep a copy for as long as they like.
      const path = `${welcomeFolder(fid)}/${crypto.randomUUID()}.${MEDIA_EXTENSIONS[file.type] ?? 'bin'}`;
      const put = () => db.storage.from(MEDIA_BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
      let { error } = await put();
      // Refused, perhaps only because the folder is full of tries nothing uses (pages closed before saving): room is
      // made, keeping the file this one replaces until it is in, and it is tried once more.
      if (error && /row-level security/i.test(error.message) && (await removeUnused(pathIn(replacing), '')) > 0) ({ error } = await put());
      if (error) throw new Error(storageProblem(error.message));
      uploadedHere.add(path);
      // A file tried a moment ago and replaced before it was ever saved goes at once, unless the saved settings use it
      // after all (a save that went through without this page hearing back).
      const previous = pathIn(replacing);
      if (previous && previous !== path && uploadedHere.has(previous)) {
        const saved = await savedWelcomeFile();
        if (saved !== null) {
          uploadedHere.delete(previous);
          if (saved !== previous) await db.storage.from(MEDIA_BUCKET).remove([previous]).catch(() => undefined);
        }
      }
      return db.storage.from(MEDIA_BUCKET).getPublicUrl(path).data.publicUrl;
    },
    async tidyWelcomeMedia(keep, replaced = '') {
      const kept = pathIn(keep);
      // Saved: no longer one of this page's tries, whatever happens below.
      uploadedHere.delete(kept);
      await removeUnused(kept, pathIn(replaced));
    },
    async walletSummary() {
      const raw = checked<WalletSummary>(await db.rpc('wallet_summary', { p_franchise: fid }));
      // Sums come back from the database as numbers or as strings, depending on their size.
      const sums = ['transactions', 'gross', 'fees_doku', 'fees_platform', 'paid_out', 'pending', 'available'] as const;
      // `blocked` and `agreed_at` are absent while the server's schema is older than this page.
      return { ...raw, blocked: raw.blocked === true, agreed_at: raw.agreed_at ?? null, ...Object.fromEntries(sums.map((key) => [key, Number(raw[key]) || 0])) };
    },
    async walletChoose(on) {
      checked(await db.rpc('wallet_choose', { p_franchise: fid, p_on: on }));
    },
    async walletEntries(offset, limit) {
      const result = await db
        .from('payments')
        .select('id,paid_at,device_name,package_name,amount,fee_doku,fee_platform,partner_ref', { count: 'exact' })
        .eq('franchise_id', fid)
        .eq('wallet', true)
        .eq('status', 'paid')
        .order('paid_at', { ascending: false })
        .range(offset, offset + limit - 1);
      return { rows: unwrap(result) as WalletEntry[], total: result.count ?? 0 };
    },
    async walletPayouts() {
      return unwrap(
        await db.from('payouts').select('id,franchise_id,amount,status,bank,requested_at,settled_at,note').eq('franchise_id', fid).order('requested_at', { ascending: false }).limit(100),
      ) as PayoutRow[];
    },
    async walletSaveBank(account) {
      checked(await db.rpc('wallet_save_bank', { p_franchise: fid, p_bank: account.bank, p_account_no: account.account_no, p_holder: account.holder }));
    },
    async walletRequest(amount) {
      checked(await db.rpc('wallet_request', { p_franchise: fid, p_amount: amount }));
    },
  };
  return watching ? watchOnly(api) : api;
}

/** The payouts page's data, for the platform owner and for finance staff alike. */
function payoutApi(db: SupabaseClient): PayoutApi {
  return {
    async payoutBoard() {
      const board = checked<PayoutBoard>(await db.rpc('admin_payouts'));
      return {
        requests: board.requests ?? [],
        wallets: (board.wallets ?? []).map((wallet) => ({
          ...wallet,
          enabled: wallet.enabled === true,
          blocked: wallet.blocked === true,
          available: Number(wallet.available) || 0,
          pending: Number(wallet.pending) || 0,
          paid_out: Number(wallet.paid_out) || 0,
        })),
        platform_fees: Number(board.platform_fees) || 0,
        doku_fees: Number(board.doku_fees) || 0,
        held: Number(board.held) || 0,
      };
    },
    async settlePayout(id, paid, note) {
      checked(await db.rpc('admin_payout_settle', { p_id: id, p_paid: paid, p_note: note }));
    },
  };
}

/** What finance staff get: the payouts, and the platform's name for the page's heading. */
export type FinanceApi = PayoutApi & { getPlatform(): Promise<PlatformConfig> };

export function createSupabaseGroupApi(db: SupabaseClient): GroupApi {
  return {
    async listFranchises() {
      const reply = checked<{ today: string; grace_days: number; franchises: GroupFranchiseRow[] }>(await db.rpc('group_overview'));
      return {
        today: reply.today,
        graceDays: reply.grace_days,
        franchises: reply.franchises.map((row) => ({ ...row, revenue_30d: Number(row.revenue_30d), sessions_30d: Number(row.sessions_30d) })),
      };
    },
    getPlatform: () => readPlatform(db),
  };
}

export function createSupabaseFinanceApi(db: SupabaseClient): FinanceApi {
  return { ...payoutApi(db), getPlatform: () => readPlatform(db) };
}

export function createSupabaseAdminApi(db: SupabaseClient): AdminApi {
  return {
    demo: false,
    ...payoutApi(db),
    async listFranchises() {
      const reply = checked<{ today: string; grace_days: number; franchises: FranchiseRow[] }>(await db.rpc('admin_franchises'));
      return {
        today: reply.today,
        graceDays: reply.grace_days,
        franchises: reply.franchises.map((row) => ({
          ...row,
          revenue_30d: Number(row.revenue_30d),
          sessions_30d: Number(row.sessions_30d),
          // Absent while the server's schema is older than this page: off, with the starting limit.
          ai_enabled: row.ai_enabled === true,
          ai_monthly_limit: Number.isInteger(row.ai_monthly_limit) ? row.ai_monthly_limit : DEFAULT_AI_MONTHLY_LIMIT,
          ai_month: Number(row.ai_month) || 0,
          // Shown unless it was switched off: also while the server's schema is older than this page.
          receipt_line: row.receipt_line !== false,
          per_booth: row.per_booth === true,
          wallet_enabled: row.wallet_enabled === true,
          wallet_blocked: row.wallet_blocked === true,
          wallet_agreed_at: row.wallet_agreed_at ?? null,
          wallet_available: Number(row.wallet_available) || 0,
        })),
      };
    },
    async saveFranchise(input) {
      const reply = checked<{ id: string }>(
        await db.rpc('admin_save_franchise', { p_id: input.id, p_name: input.name, p_active: input.active, p_paid_until: input.paid_until, p_note: input.note }),
      );
      return reply.id;
    },
    async deleteFranchise(id) {
      // Through the server function, which also deletes the logins of the franchise's admins.
      await callFunction(db, 'admin', { action: 'franchise-delete', franchise_id: id });
      // Its welcome screen files sit in the public bucket, outside the database: they go too.
      await emptyFolder(db, welcomeFolder(id));
    },
    async listMembers(franchiseId) {
      return checked<{ members: MemberRow[] }>(await db.rpc('admin_members', { p_franchise: franchiseId })).members;
    },
    async addMember(franchiseId, email, password) {
      await callFunction(db, 'admin', { action: 'member-add', franchise_id: franchiseId, email, password });
    },
    async setMemberPassword(userId, password) {
      await callFunction(db, 'admin', { action: 'member-password', user_id: userId, password });
    },
    async removeMember(userId) {
      await callFunction(db, 'admin', { action: 'member-remove', user_id: userId });
    },
    getPlatform: () => readPlatform(db),
    async savePlatform(config) {
      unwrap(await db.from('platform').update({ config }).eq('id', 1).select('id'));
    },
    async setFranchiseReceiptLine(id, shown) {
      checked(await db.rpc('admin_franchise_receipt_line', { p_franchise: id, p_shown: shown }));
    },
    async setFranchisePerBooth(id, on) {
      checked(await db.rpc('admin_franchise_per_booth', { p_franchise: id, p_on: on }));
    },
    async getPlans() {
      return checked<SavedPlans>(await db.rpc('admin_sub_plans'));
    },
    async savePlans(plans, promoUntil) {
      checked(await db.rpc('admin_save_sub_plans', { p_plans: plans, p_promo_until: promoUntil }));
    },
    async allowFranchiseWallet(id, allowed) {
      checked(await db.rpc('admin_franchise_wallet_allow', { p_franchise: id, p_allowed: allowed }));
    },
    async listGroups() {
      return checked<{ users: GroupRow[] }>(await db.rpc('admin_groups')).users.map((user) => ({ ...user, franchises: user.franchises ?? [] }));
    },
    async addGroup(email, password) {
      return (await callFunction<{ user_id: string }>(db, 'admin', { action: 'group-add', email, password })).user_id;
    },
    async setGroupFranchises(userId, franchiseIds) {
      checked(await db.rpc('admin_group_set', { p_user: userId, p_franchises: franchiseIds }));
    },
    async setGroupPassword(userId, password) {
      await callFunction(db, 'admin', { action: 'group-password', user_id: userId, password });
    },
    async removeGroup(userId) {
      await callFunction(db, 'admin', { action: 'group-remove', user_id: userId });
    },
    async listFinance() {
      return checked<{ users: MemberRow[] }>(await db.rpc('admin_finance')).users;
    },
    async addFinance(email, password) {
      await callFunction(db, 'admin', { action: 'finance-add', email, password });
    },
    async setFinancePassword(userId, password) {
      await callFunction(db, 'admin', { action: 'finance-password', user_id: userId, password });
    },
    async removeFinance(userId) {
      await callFunction(db, 'admin', { action: 'finance-remove', user_id: userId });
    },
    async setFranchiseAi(id, enabled, monthlyLimit) {
      checked(await db.rpc('admin_franchise_ai', { p_franchise: id, p_enabled: enabled, p_limit: monthlyLimit }));
    },
    aiStatus: (check) => callFunction<AiStatus>(db, 'share-ai', { action: 'status', check }),
    async aiUsage() {
      return checked<AiUsage>(await db.rpc('ai_usage'));
    },
    async aiExamples() {
      const [list, saved] = await Promise.all([
        callFunction<{ styles: { id: string; label: string }[] }>(db, 'share-ai', { action: 'example-styles' }),
        db.from('ai_examples').select('style,url'),
      ]);
      const urls = new Map(((unwrap(saved) ?? []) as { style: string; url: string }[]).map((row) => [row.style, row.url]));
      return { sample: urls.get('sample') ?? '', styles: list.styles.map(({ id, label }) => ({ id, label, example: urls.get(id) ?? '' })) };
    },
    async aiDrawExample(style, photo) {
      const sent = style && photo ? { style, photo: await base64Of(photo), type: photo.type } : style ? { style } : {};
      const drawn = await callFunction<{ image?: string; type?: string }>(db, 'share-ai', { action: 'example', ...sent });
      if (!drawn.image || !drawn.type) throw new Error(FUNCTION_ERRORS.failed);
      return blobOf(drawn.image, drawn.type);
    },
    async aiSaveExample(style, picture) {
      const name = `${style}-${crypto.randomUUID()}.${MEDIA_EXTENSIONS[picture.type] ?? 'bin'}`;
      const { error } = await db.storage.from(MEDIA_BUCKET).upload(`${AI_FOLDER}/${name}`, picture, { contentType: picture.type, cacheControl: '31536000', upsert: false });
      if (error) throw new Error(storageProblem(error.message));
      const address = db.storage.from(MEDIA_BUCKET).getPublicUrl(`${AI_FOLDER}/${name}`).data.publicUrl;
      checked(await db.rpc('admin_ai_example_set', { p_style: style, p_url: address }));
      await removeOtherExamples(db, style, name);
      return address;
    },
    async aiClearExample(style) {
      checked(await db.rpc('admin_ai_example_set', { p_style: style, p_url: null }));
      await removeOtherExamples(db, style, '');
    },
  };
}
