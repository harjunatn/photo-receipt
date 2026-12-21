import type { RasterSettings } from './image/dither';
import type { CutMode, RasterMode } from './printer/escpos';
import { useStore } from './store';

export type TransportKind = 'bluetooth' | 'usb' | 'serial' | 'preview';
export type BleWriteMode = 'auto' | 'with-response' | 'without-response';

/** A price option: what one session costs and how many copies it prints. */
export interface PackageDef {
  id: string;
  name: string;
  description: string;
  /** Rupiah. 0 means the session starts without payment. */
  price: number;
  /** Copies printed per session. */
  prints: number;
  active: boolean;
  /**
   * Whether the guest also gets a boomerang and a slideshow video with the download.
   * Absent (prices saved before videos existed) counts as yes.
   */
  videos?: boolean;
}

export type BoomerangMode = 'frame' | 'end';

/** The boomerang's mode; anything unknown (an older or damaged setting) is the default, in the frame. */
export function boomerangMode(settings: Pick<Settings, 'share'>): BoomerangMode {
  return settings.share.boomerang === 'end' ? 'end' : 'frame';
}

/** Whether a price includes the boomerang and the slideshow video. */
export function includesVideos(pkg: PackageDef): boolean {
  return pkg.videos !== false;
}

/** What fills the welcome screen behind its words. A GIF counts as a picture. */
export type WelcomeBackground = 'theme' | 'color' | 'image' | 'video';
export type WelcomeAlign = 'left' | 'center' | 'right';
export type WelcomePlace = 'top' | 'middle' | 'bottom';
/**
 * Who lays the welcome screen out. 'template': the booth draws the outlet's name, the price and the start button over
 * the background. 'custom': the franchise's own picture or video is the whole screen, and the booth adds nothing but
 * the start button: unseen, over the one drawn in the design, or drawn by the booth where the design has none.
 */
export type WelcomeLayout = 'template' | 'custom';

/** The welcome screen as the franchise arranged it in its dashboard; the same on all its tablets. */
export interface WelcomeSettings {
  background: WelcomeBackground;
  /** The canvas, for 'color'. */
  color: string;
  /** The public address of the picture or video, for 'image' and 'video'. */
  media: string;
  /** 0–80 (%): a veil over the picture or video that keeps the words readable: dark under light words, light under dark ones. */
  veil: number;
  /** Dark words for a light background, light words for a dark one. */
  ink: 'dark' | 'light';
  /** Where the words sit, across and down. */
  align: WelcomeAlign;
  place: WelcomePlace;
  /** The small label above the name; empty leaves it out. */
  label: string;
  /** The words on the big start button. */
  button: string;
  /** The blue band carrying the outlet's line. */
  ribbon: boolean;
  /** Sample prints of the first frames. */
  prints: boolean;
  layout: WelcomeLayout;
  /**
   * For 'custom': where the start button lies, in percent of the picture or video (from its left, from its top,
   * wide, high). Tied to the picture, not to the screen, so it stays on the button drawn there on any tablet.
   */
  startX: number;
  startY: number;
  startW: number;
  startH: number;
  /**
   * For 'custom': the booth draws the start button itself, filling the area above, with the words of `button` in
   * these two colours. Off for a design that has its button drawn in it.
   */
  startShown: boolean;
  startColor: string;
  startInk: string;
}

export interface Settings {
  brand: {
    title: string;
    subtitle: string;
    accent: string;
  };
  welcome: WelcomeSettings;
  session: {
    countdownSec: number;
    /** Seconds without a touch before the booth moves on by itself. */
    idleSec: number;
    mirrorPreview: boolean;
    mirrorPhoto: boolean;
    /** '' = front camera, 'demo' = generated test picture, otherwise a device id. */
    cameraId: string;
    sound: boolean;
    /** Let guests pick a photo style (normal, sketch, comic…) before printing. */
    guestStyles: boolean;
    /**
     * A digital zoom into the camera, for a tablet in a box whose edge the camera sees: 1 to 3, and where the part kept
     * lies (-100 … 100 across and down, in the camera's own picture). See lib/cameraView.
     */
    cameraZoom: number;
    cameraX: number;
    cameraY: number;
  };
  frames: {
    /** Ids of the frames guests can choose, in the order they are shown. */
    active: string[];
  };
  receipt: {
    title: string;
    subtitle: string;
    /** Data URL of a logo printed above the title. */
    logo: string;
    showMeta: boolean;
    quoteTitle: string;
    quotes: string[];
    closing: string;
    social: string;
    qrUrl: string;
    qrCaption: string;
    barcode: boolean;
  };
  /** The session as a newspaper front page, among the guest's downloads. */
  news: {
    enabled: boolean;
    /** The big word across the page: where this booth stands. Empty uses the booth's name. */
    headline: string;
  };
  packages: PackageDef[];
  /** Which ways of paying the guest is offered. */
  payment: {
    /** Offer QRIS at all. */
    qris: boolean;
    /**
     * true: a QR is made for every session through the payment provider and the
     * session starts by itself once it is paid. false: the merchant's own static
     * QRIS image is shown and staff confirm the payment with their PIN.
     */
    qrisAuto: boolean;
    /** Data URL of the merchant's static QRIS image, for the manual way. */
    qrisImage: string;
    /** Pay staff in cash. */
    cash: boolean;
    /**
     * Staff confirm a cash payment with their PIN before the session starts. Off only for booths
     * that are always attended: without it anyone can start a session that is recorded as paid.
     */
    cashConfirm: boolean;
    /** The same for the static QRIS image (never asked for automatic QRIS, which checks the payment itself). */
    qrisConfirm: boolean;
    /** Single-use voucher codes typed by the guest. */
    voucher: boolean;
  };
  printer: {
    transport: TransportKind;
    paperWidth: 58 | 80;
    /** Printable dots per line: 384 for most 58 mm printers, 576 for 80 mm. */
    dots: number;
    cut: CutMode;
    feedLines: number;
    rasterMode: RasterMode;
    bandRows: number;
    /** Milliseconds to wait after each image band. */
    bandDelayMs: number;
    /** Bytes per Bluetooth write. */
    bleChunk: number;
    bleChunkDelayMs: number;
    bleWrite: BleWriteMode;
    /** Most bytes a second sent over Bluetooth LE; 0 for no limit. */
    bleRate: number;
    /** Zero bytes after each part of the image over Bluetooth LE, so lost data does not turn the rest into text. */
    bleGuard: boolean;
    baudRate: number;
    /** Offer every USB device in the chooser, for printers that do not report the printer class. */
    usbShowAll: boolean;
    raster: RasterSettings;
  };
  /**
   * Digital copies guests download through a QR code. Every session gets one (shown at the end of
   * the session and in the history); this only decides whether the code is also printed.
   */
  share: {
    /** Print the download QR code on the receipt; off makes the receipt shorter. */
    printQr: boolean;
    /**
     * How a session's boomerang is made, when its price includes videos. 'frame': a short burst is
     * kept, unannounced, around every photo, and the boomerang is the guest's frame with each photo
     * moving. 'end': one full-screen boomerang recorded in its own step after the last photo.
     */
    boomerang: BoomerangMode;
  };
  storage: {
    /** Keep session photos on this device so they can be reprinted. */
    keepPhotos: boolean;
    maxSessions: number;
  };
  admin: {
    pin: string;
  };
  /** Set by the platform owner for every franchise; tablets only show it. */
  platform: {
    name: string;
    /** Small text on the guest screens. */
    watermark: string;
    /** Last line of every receipt. */
    receiptLine: string;
    /** This franchise's guests are offered an AI version of a photo; the booth then also sends the photos without their frame. */
    ai: boolean;
    /** Hours a tablet may go without reaching the dashboard before it stops taking guests; 0 = no limit. */
    offlineHours: number;
  };
}

export const DEFAULT_PIN = '1234';

/**
 * Whether the outlet picked an accent colour of its own. The colour every outlet started with (and
 * that earlier versions showed) counts as "never chosen": the booth then uses its theme's own colour.
 */
export function hasOwnAccent(accent: string): boolean {
  return accent.trim().toLowerCase() !== DEFAULT_SETTINGS.brand.accent;
}

export const DEFAULT_SETTINGS: Settings = {
  brand: {
    // Empty until the franchise's own name arrives from its dashboard; the screens then fall back to the
    // franchise's or the platform's name, never to another franchise's.
    title: '',
    subtitle: 'Foto seru, langsung tercetak ala struk belanja',
    accent: '#c2552d',
  },
  // The theme's own look until the franchise arranges its own.
  welcome: {
    background: 'theme',
    color: '#f7f6f2',
    media: '',
    veil: 0,
    ink: 'dark',
    align: 'left',
    place: 'middle',
    label: 'Photobooth struk — cetak instan',
    button: 'Mulai foto',
    ribbon: true,
    prints: true,
    layout: 'template',
    startX: 35,
    startY: 68,
    startW: 30,
    startH: 16,
    startShown: false,
    startColor: '#0235fe',
    startInk: '#ffffff',
  },
  session: {
    countdownSec: 3,
    idleSec: 90,
    mirrorPreview: true,
    mirrorPhoto: false,
    cameraId: '',
    sound: true,
    guestStyles: true,
    cameraZoom: 1,
    cameraX: 0,
    cameraY: 0,
  },
  frames: {
    active: ['klasik', 'kolase', 'film', 'polaroid', 'nota', 'pesta', 'potret'],
  },
  receipt: {
    // Replaced by the outlet's name the first time a tablet is paired (see applyRemote).
    title: 'PHOTOBOOTH',
    subtitle: 'Terima kasih sudah mampir!',
    logo: '',
    showMeta: true,
    quoteTitle: 'CATATAN HARI INI',
    quotes: [
      'Senyum hari ini, kenangan selamanya.',
      'Momen kecil, cerita besar.',
      'Bukti sah kita pernah seseru ini.',
      'Total belanja: kenangan tak ternilai.',
    ],
    closing: 'Simpan struk ini baik-baik ya.',
    social: '',
    qrUrl: '',
    qrCaption: 'Scan & follow kami',
    barcode: true,
  },
  news: {
    enabled: true,
    headline: '',
  },
  // One active price keeps the guest flow to "frame → pay → photo". Turning on
  // a second one adds a choice at the payment step.
  packages: [
    { id: 'satu', name: '1 lembar', description: 'Satu sesi foto, dicetak 1 lembar', price: 15000, prints: 1, active: true },
    {
      id: 'berdua',
      name: '2 lembar',
      description: 'Satu sesi foto, dicetak 2 lembar — bawa pulang berdua',
      price: 25000,
      prints: 2,
      active: false,
    },
  ],
  payment: {
    qris: false,
    qrisAuto: false,
    qrisImage: '',
    cash: true,
    cashConfirm: true,
    qrisConfirm: true,
    voucher: true,
  },
  printer: {
    transport: 'usb',
    paperWidth: 80,
    dots: 576,
    cut: 'partial',
    feedLines: 3,
    rasterMode: 'gsv0',
    bandRows: 96,
    bandDelayMs: 0,
    bleChunk: 100,
    bleChunkDelayMs: 0,
    bleWrite: 'auto',
    bleRate: 4000,
    bleGuard: true,
    baudRate: 9600,
    usbShowAll: false,
    // Mid-tones are lifted because thermal dots spread; brightness and contrast
    // stay neutral so that light skin tones are not pushed to blank paper.
    raster: {
      brightness: 0,
      contrast: 0,
      gamma: 1.3,
      density: 92,
      detail: 35,
      autoLevels: true,
      dither: 'atkinson',
    },
  },
  share: {
    printQr: true,
    boomerang: 'frame',
  },
  storage: {
    keepPhotos: true,
    maxSessions: 150,
  },
  admin: {
    pin: DEFAULT_PIN,
  },
  platform: {
    name: 'Hello Snaply',
    watermark: 'didukung oleh Hello Snaply',
    receiptLine: 'in collaboration with @hellosnaply',
    ai: false,
    offlineHours: 0,
  },
};

// v2: packages no longer carry a layout, and payment methods were renamed.
const STORAGE_KEY = 'booth.settings.v2';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Overlays saved values on the defaults, so settings saved by an older version
 * pick up new fields and values of the wrong type are dropped rather than trusted.
 */
export function mergeSettings<T>(defaults: T, saved: unknown): T {
  if (isPlainObject(defaults)) {
    if (!isPlainObject(saved)) return defaults;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(defaults)) out[key] = mergeSettings(defaults[key], saved[key]);
    return out as T;
  }
  // Lists (packages, quotes) are taken whole: merging them item by item would resurrect deleted entries.
  if (Array.isArray(defaults)) return Array.isArray(saved) ? (saved as T) : defaults;
  return saved !== null && typeof saved === typeof defaults ? (saved as T) : defaults;
}

function load(): Settings {
  let saved: unknown;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
  } catch {
    // Unreadable or corrupted settings: start from defaults rather than fail to boot.
  }
  // Cloned so that editing the settings can never alter the built-in defaults.
  return structuredClone(mergeSettings(DEFAULT_SETTINGS, saved));
}

let current: Settings = load();
const listeners = new Set<() => void>();

// The booth may be open twice on one tablet (the installed app and a Chrome tab). Take over what the
// other one saves, so that a stale copy here never writes old values back over it.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    current = load();
    listeners.forEach((listener) => listener());
  });
}

export const settingsStore = {
  get: (): Settings => current,
  /** Applies a change to a copy of the settings, saves it and notifies the UI. */
  update(change: (draft: Settings) => void): void {
    const draft = structuredClone(current);
    change(draft);
    current = draft;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    listeners.forEach((listener) => listener());
  },
  replace(next: unknown): void {
    current = structuredClone(mergeSettings(DEFAULT_SETTINGS, next));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    listeners.forEach((listener) => listener());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useSettings(): Settings {
  return useStore(settingsStore);
}

export type PaymentChoice = 'qris' | 'cash' | 'voucher';

/**
 * The payment methods to offer. Manual QRIS needs its image; and so that a paid
 * session can always be started, cash stays available when nothing else is on.
 */
export function paymentChoices(payment: Settings['payment']): PaymentChoice[] {
  const choices: PaymentChoice[] = [];
  if (payment.qris && (payment.qrisAuto || payment.qrisImage)) choices.push('qris');
  if (payment.cash) choices.push('cash');
  if (payment.voucher) choices.push('voucher');
  return choices.length > 0 ? choices : ['cash'];
}

export function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
}
