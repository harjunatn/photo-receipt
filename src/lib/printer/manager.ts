import type { BitImage } from '../image/types';
import { settingsStore, type TransportKind } from '../settings';
import { createPersistedStore, createStore, useStore } from '../store';
import { sleep } from '../util';
import { decodeJob } from './decode';
import { concatBytes, encodeJob, type Bytes } from './escpos';
import { createTransport, PreviewTransport, transportSupported, type LinkInfo, type Transport } from './transports';

export interface PrinterState {
  status: 'disconnected' | 'connecting' | 'connected' | 'printing';
  kind: TransportKind;
  deviceName: string;
  /** Last problem, in words an operator can act on. Empty when all is well. */
  error: string;
  /** 0..1 while printing. */
  progress: number;
  /** What the simulated printer produced last, shown on screen instead of paper. */
  simulated: BitImage | null;
  /** How the open link carries data, where that can differ from printer to printer (Bluetooth LE). */
  link: LinkInfo | null;
  /** The last receipt sent: when, how many bytes went out, how long that took and whether it went through. */
  lastPrint: { at: number; bytes: number; ms: number; ok: boolean } | null;
}

const state = createStore<PrinterState>({
  status: 'disconnected',
  kind: settingsStore.get().printer.transport,
  deviceName: '',
  error: '',
  progress: 0,
  simulated: null,
  link: null,
  lastPrint: null,
});

/** One print that broke off, or a printer that went away, kept so staff can see a pattern. */
export interface PrintProblem {
  at: number;
  kind: TransportKind;
  device: string;
  /** How much of the receipt had been sent, 0…1; null when it happened between prints. */
  progress: number | null;
  message: string;
  /** How the link was carrying data at that moment (Bluetooth LE), e.g. "ff00 wn confirmed 100". */
  link?: string;
}

/** The last problems, newest first, kept on this tablet for the Printer tab. */
export const printProblems = createPersistedStore<PrintProblem[]>('booth.printer.problems.v1', []);
const MAX_PROBLEMS = 20;

/** The stored problems; an entry damaged into something else than a list reads as none. */
function problemList(): PrintProblem[] {
  const stored: unknown = printProblems.get();
  return Array.isArray(stored) ? (stored as PrintProblem[]) : [];
}

/** A link's details in a few words, for the problem list and the dashboard. */
export function linkSummary(link: LinkInfo | null): string {
  if (!link) return '';
  return [
    link.service,
    link.can,
    link.mode && `${link.mode} ${link.packet}`,
    link.fallbacks > 0 && `fallbacks ${link.fallbacks}`,
    link.retries > 0 && `retries ${link.retries}`,
  ]
    .filter(Boolean)
    .join(' ');
}

function noteProblem(progress: number | null, message: string): void {
  const { kind, deviceName, link } = state.get();
  const [last] = problemList();
  // A broken-off print often reports twice (the failed write, then the disconnect); keep one.
  if (last && Date.now() - last.at < 5000) return;
  const problem: PrintProblem = { at: Date.now(), kind, device: deviceName, progress, message };
  if (link) problem.link = linkSummary(link);
  printProblems.set([problem, ...problemList()].slice(0, MAX_PROBLEMS));
}

/**
 * What the tablet tells the dashboard about its printer: its state and kind of link, and, so a
 * print that came out wrong at an outlet can be looked into from afar, its name, how the link
 * carries data, the last receipt sent and the latest problems. Never throws: reporting in must
 * not fail over a detail.
 */
export function printerReport(): Record<string, unknown> {
  const { status, kind, deviceName, link, lastPrint } = state.get();
  const report: Record<string, unknown> = { printer: status, transport: kind };
  try {
    Object.assign(report, { device: deviceName, link: linkSummary(link), print: lastPrint, problems: problemList().slice(0, 3) });
  } catch {
    // The state and the kind of link are what the dashboard cannot do without; they are in already.
  }
  return report;
}

/**
 * Bytes a print that broke off may still owe the printer. A receipt goes out as
 * image blocks, each announcing how many bytes follow; a printer cut off in the
 * middle of one keeps waiting for the rest. It would take the start of the next
 * receipt as those bytes, then read what is left as text: rows of Chinese-looking
 * characters at the top of the next print. Kept on the tablet so a reload does
 * not forget it.
 */
const OWED_KEY = 'booth.printer.owed.v1';
/**
 * More than a printer can be left waiting for: the largest image command, at the widest paper and
 * the tallest block, is about 107 KB. A stored number above this is damaged, or counts zeros
 * between commands as well; it is cut down to this, which pays any real debt without sending
 * zeros for minutes.
 */
const MAX_OWED = 128 * 1024;

export function owedBytes(): number {
  try {
    const stored = Number(localStorage.getItem(OWED_KEY));
    return Number.isFinite(stored) && stored > 0 ? Math.min(MAX_OWED, Math.floor(stored)) : 0;
  } catch {
    return 0;
  }
}

function setOwed(bytes: number): void {
  try {
    if (bytes > 0) localStorage.setItem(OWED_KEY, String(bytes));
    else localStorage.removeItem(OWED_KEY);
  } catch {
    // Without storage the next print may start garbled; nothing else breaks.
  }
}

/**
 * What to send before a receipt after one broke off: zero bytes, as many as the
 * block that was cut could still be waiting for. They finish that block as blank
 * rows (a centimetre or so of white paper); any left over are ignored by the
 * printer, which skips the zero byte when it reads commands.
 */
export function catchUpBytes(owed: number): Bytes {
  return new Uint8Array(owed);
}

let transport: Transport | null = null;
/**
 * Goes up when the operator disconnects on purpose, so that an attempt still
 * running from before does not connect the printer again behind their back.
 */
let generation = 0;
/** False once the operator disconnects on purpose, so the booth stops trying to reconnect. */
let wanted = false;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function patch(change: Partial<PrinterState>): void {
  state.set({ ...state.get(), ...change });
}

function describe(error: unknown): string {
  if (error instanceof DOMException && error.name === 'NotFoundError') return 'Tidak ada printer yang dipilih.';
  if (error instanceof DOMException && error.name === 'SecurityError') {
    return 'Browser menolak akses ke printer. Pastikan halaman dibuka lewat HTTPS.';
  }
  if (error instanceof DOMException && error.name === 'NetworkError') return 'Sambungan ke printer putus di tengah pengiriman data.';
  // The browser's own words for a Bluetooth packet that failed ("GATT operation failed for unknown reason.").
  if (error instanceof Error && /^GATT\b/i.test(error.message)) return 'Printer Bluetooth tidak menerima data yang dikirim. Coba cetak lagi.';
  if (error instanceof Error && error.message) return error.message;
  return 'Terjadi kesalahan pada printer.';
}

function connectOptions() {
  const { baudRate, usbShowAll } = settingsStore.get().printer;
  return { baudRate, usbShowAll };
}

function newTransport(kind: TransportKind): Transport {
  const made = createTransport(kind);
  made.onDisconnect = handleUnexpectedDisconnect;
  return made;
}

function ensureTransport(): Transport {
  const kind = settingsStore.get().printer.transport;
  if (transport?.kind !== kind) transport = newTransport(kind);
  return transport;
}

function handleUnexpectedDisconnect(): void {
  const before = state.get();
  // While printing, the print itself reports how far it got.
  if (before.status !== 'printing') noteProblem(null, 'Printer terputus saat tidak sedang mencetak.');
  patch({ status: 'disconnected', error: 'Koneksi ke printer terputus.', progress: 0 });
  scheduleRetry(3000);
}

/** Keeps trying to get the printer back, e.g. after it was switched off and on again. */
function scheduleRetry(delayMs: number): void {
  clearTimeout(retryTimer);
  if (!wanted) return;
  retryTimer = setTimeout(async () => {
    if (!wanted || state.get().status !== 'disconnected') return;
    if (!(await printer.reconnect())) scheduleRetry(Math.min(delayMs * 2, 30_000));
  }, delayMs);
}

export const printer = {
  state,

  /**
   * Opens the browser's printer chooser. Must be called from a tap handler.
   * With another kind of link than the current one, the current printer stays
   * connected until the new one is; only then is it let go, and the new kind
   * becomes the one the booth reconnects to after a reload.
   */
  async connect(kind: TransportKind = settingsStore.get().printer.transport): Promise<boolean> {
    clearTimeout(retryTimer);
    const mine = generation;
    const before = state.get();
    const previous = transport;
    const switching = previous !== null && previous.kind !== kind;
    patch({ status: 'connecting', error: '', kind });
    try {
      // Made inside the try: a kind this browser cannot do throws, like a failed link.
      const next = previous?.kind === kind ? previous : newTransport(kind);
      const deviceName = await next.connect(connectOptions());
      if (mine !== generation) return false;
      if (switching && previous) {
        previous.onDisconnect = null;
        await previous.disconnect().catch(() => undefined);
      }
      transport = next;
      wanted = true;
      if (settingsStore.get().printer.transport !== kind) settingsStore.update((s) => void (s.printer.transport = kind));
      patch({ status: 'connected', deviceName, error: '', kind, link: next.describeLink?.() ?? null });
      return true;
    } catch (error) {
      // Another attempt may have connected meanwhile; a late failure must not undo that.
      if (mine !== generation || state.get().status === 'connected') return state.get().status === 'connected';
      if (switching && previous && before.status === 'connected') {
        // Trying another printer failed: the one that was working stays in use.
        patch({ status: 'connected', kind: previous.kind, deviceName: before.deviceName, error: describe(error) });
        return false;
      }
      patch({ status: 'disconnected', error: describe(error) });
      // The operator asked for this printer, so keep trying in the background too.
      if (wanted) scheduleRetry(5000);
      return false;
    }
  },

  /** Reconnects without prompting, when the browser still has permission for the printer. */
  async reconnect(): Promise<boolean> {
    const kind = settingsStore.get().printer.transport;
    if (!transportSupported(kind) || state.get().status !== 'disconnected') return false;
    const mine = generation;
    patch({ status: 'connecting', kind });
    try {
      const deviceName = await ensureTransport().reconnect(connectOptions());
      if (mine !== generation) return false;
      if (deviceName === null) {
        if (state.get().status !== 'connected') patch({ status: 'disconnected' });
        return state.get().status === 'connected';
      }
      wanted = true;
      patch({ status: 'connected', deviceName, error: '', link: transport?.describeLink?.() ?? null });
      return true;
    } catch {
      if (mine === generation && state.get().status !== 'connected') patch({ status: 'disconnected' });
      return false;
    }
  },

  async disconnect(): Promise<void> {
    wanted = false;
    generation += 1;
    clearTimeout(retryTimer);
    await transport?.disconnect().catch(() => undefined);
    transport = null;
    patch({ status: 'disconnected', deviceName: '', error: '', progress: 0, link: null });
  },

  /** Prints the image the given number of times. Rejects with a readable message on failure. */
  async print(bits: BitImage, copies = 1): Promise<void> {
    const active = transport;
    if (!active || state.get().status === 'disconnected' || state.get().status === 'connecting') {
      throw new Error('Printer belum terhubung.');
    }
    if (state.get().status === 'printing') throw new Error('Printer masih mencetak.');

    const p = settingsStore.get().printer;
    const simulated = active instanceof PreviewTransport;
    const segments = encodeJob(bits, {
      rasterMode: p.rasterMode,
      bandRows: p.bandRows,
      feedLines: p.feedLines,
      cut: p.cut,
      // Room for two lost packets after each block; other links lose nothing without saying so.
      guardBytes: active.kind === 'bluetooth' && p.bleGuard ? Math.min(1024, Math.max(128, 2 * Math.round(p.bleChunk))) : 0,
    });
    const total = segments.reduce((sum, s) => sum + s.length, 0) * copies;
    const largest = segments.reduce((max, s) => Math.max(max, s.length), 0);
    const startedAt = Date.now();
    let sent = 0;
    const finish = (ok: boolean) => ({ link: active.describeLink?.() ?? null, lastPrint: { at: startedAt, bytes: sent, ms: Date.now() - startedAt, ok } });

    patch({ status: 'printing', progress: 0, error: '' });
    try {
      if (!simulated) {
        const owed = owedBytes();
        if (owed > 0) await active.write(catchUpBytes(owed), p);
        // Until this receipt is out, the printer may be left waiting in the middle of a block: by a
        // link that breaks (which can show one block late, or not at all), or by the page going away
        // (a reload, a tablet that switches off). So the debt is written down first and struck off
        // at the end. A whole block is always enough, and zeros the printer does not need cost no paper.
        setOwed(largest);
      }
      for (let copy = 0; copy < copies; copy++) {
        for (const segment of segments) {
          await active.write(segment, p);
          sent += segment.length;
          patch({ progress: sent / total });
          if (p.bandDelayMs > 0) await sleep(p.bandDelayMs);
        }
      }
      if (!simulated) setOwed(0);
      if (active instanceof PreviewTransport) {
        patch({ simulated: decodeJob(concatBytes(active.takeJob())).image });
      }
      patch({ status: 'connected', progress: 1, ...finish(true) });
    } catch (error) {
      const message = describe(error);
      // The problem list also keeps the browser's own words, which tell one kind of failure from another.
      const raw = error instanceof Error && error.message !== message ? ` [${error.message}]` : '';
      patch(finish(false));
      noteProblem(sent / total, (state.get().status === 'disconnected' ? `Koneksi terputus. ${message}` : message) + raw);
      // A failed write usually means the link is gone; only the transport's own
      // disconnect event knows for sure, so stay "connected" unless it fired.
      if (state.get().status === 'printing') patch({ status: 'connected', progress: 0, error: message });
      else patch({ error: message });
      throw new Error(message);
    }
  },

  dismissSimulated(): void {
    patch({ simulated: null });
  },
};

export function usePrinter(): PrinterState {
  return useStore(state);
}
