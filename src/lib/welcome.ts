import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, type WelcomeAlign, type WelcomeBackground, type WelcomeLayout, type WelcomePlace, type WelcomeSettings } from './settings';

const BACKGROUNDS: WelcomeBackground[] = ['theme', 'color', 'image', 'video'];
const ALIGNS: WelcomeAlign[] = ['left', 'center', 'right'];
const PLACES: WelcomePlace[] = ['top', 'middle', 'bottom'];
const LAYOUTS: WelcomeLayout[] = ['template', 'custom'];

/** The most a veil may cover: beyond it the picture would hardly show. */
export const MAX_VEIL = 80;

/** Files a franchise may put behind its welcome screen, and how big. A GIF is a picture. */
export const WELCOME_FILES = {
  image: { types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], maxBytes: 10 * 1024 * 1024, label: 'JPG, PNG, WebP atau GIF, paling besar 10 MB' },
  video: { types: ['video/mp4', 'video/webm'], maxBytes: 30 * 1024 * 1024, label: 'MP4 atau WebM, paling besar 30 MB' },
} as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function words(value: unknown, fallback: string, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : fallback;
}

/** A colour as a colour picker gives it (#rrggbb), in small letters. */
function hex(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

/**
 * A file address a tablet may load: a web address on https (http only for a computer's own test server).
 * The dashboard's preview may also show a file not uploaded yet (blob:), which never reaches a tablet.
 */
export function mediaAddress(value: unknown, preview = false): string {
  if (typeof value !== 'string' || value.length > 600) return '';
  const address = value.trim();
  if (preview && address.startsWith('blob:')) return address;
  try {
    const url = new URL(address);
    if (url.protocol === 'https:') return url.href;
    if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) return url.href;
  } catch {
    // Not an address at all.
  }
  return '';
}

/**
 * Whether a file is a picture or a video, by the end of its name (an upload is always named by its type); null when
 * the name does not say. A file kept in this browser only (the example dashboard's) says it after '#'.
 */
export function mediaKind(address: string): 'image' | 'video' | null {
  if (address.startsWith('blob:')) {
    const hint = address.split('#')[1];
    if (hint === 'image' || hint === 'video') return hint;
  }
  const name = address.split(/[?#]/)[0].toLowerCase();
  if (/\.(mp4|webm)$/.test(name)) return 'video';
  if (/\.(jpe?g|png|webp|gif)$/.test(name)) return 'image';
  return null;
}

/** Whether the file can be this background: a picture for a picture, a video for a video. A name that does not say is let through. */
export function fitsBackground(address: string, background: WelcomeBackground): boolean {
  const kind = mediaKind(address);
  return kind === null || kind === background;
}

/** What a welcome screen shows behind its words: a picture or a video only with a file for it, the theme otherwise. */
export function shownBackground(background: WelcomeBackground, media: string): WelcomeBackground {
  return (background === 'image' || background === 'video') && !(media && fitsBackground(media, background)) ? 'theme' : background;
}

/** The start button of a design of the franchise's own, in percent of its picture or video. */
export interface StartArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A rectangle on the screen, in pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The smallest a start area may be, in percent of the picture: a finger must still find it. */
export const MIN_START = 4;

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const tenth = (value: number) => Math.round(value * 10) / 10;

export function startOf(welcome: Pick<WelcomeSettings, 'startX' | 'startY' | 'startW' | 'startH'>): StartArea {
  return { x: welcome.startX, y: welcome.startY, w: welcome.startW, h: welcome.startH };
}

/**
 * A start area that lies inside its picture: no smaller than a finger needs, no bigger than the picture, and not
 * hanging over its edge. Anything that is not a number is taken from `fallback`.
 */
export function fitStart(area: { x?: unknown; y?: unknown; w?: unknown; h?: unknown }, fallback: StartArea = startOf(DEFAULT_SETTINGS.welcome)): StartArea {
  const number = (value: unknown, otherwise: number) => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise);
  const w = tenth(between(number(area.w, fallback.w), MIN_START, 100));
  const h = tenth(between(number(area.h, fallback.h), MIN_START, 100));
  return { x: tenth(between(number(area.x, fallback.x), 0, 100 - w)), y: tenth(between(number(area.y, fallback.y), 0, 100 - h)), w, h };
}

/**
 * Where a picture lies on a screen it is drawn to cover: centred, as big as it must be to leave no gap, so it hangs
 * over the edges where its shape is not the screen's.
 */
export function coverBox(screen: { width: number; height: number }, media: { width: number; height: number }): Box {
  const scale = Math.max(screen.width / media.width, screen.height / media.height);
  const width = media.width * scale;
  const height = media.height * scale;
  return { left: (screen.width - width) / 2, top: (screen.height - height) / 2, width, height };
}

/** The start area on the screen, where the picture lies at `cover`. It may hang over the screen's edge with the picture. */
export function startBox(area: StartArea, cover: Box): Box {
  return {
    left: cover.left + (area.x / 100) * cover.width,
    top: cover.top + (area.y / 100) * cover.height,
    width: (area.w / 100) * cover.width,
    height: (area.h / 100) * cover.height,
  };
}

/** The reverse: a rectangle on the screen as a start area of the picture lying at `cover`. */
export function startFromBox(box: Box, cover: Box): StartArea {
  return fitStart({
    x: ((box.left - cover.left) / cover.width) * 100,
    y: ((box.top - cover.top) / cover.height) * 100,
    w: (box.width / cover.width) * 100,
    h: (box.height / cover.height) * 100,
  });
}

/** The least of a start area that must be on the screen, in pixels, for a guest to find it. */
const MIN_TOUCH = 32;

/**
 * What a guest can touch to start: the part of the start area that is on the screen. On a screen whose shape cuts the
 * button off the picture (hardly anything of it is left), the whole screen starts instead, so no booth is ever
 * without a way in.
 */
export function touchBox(area: StartArea, cover: Box, screen: { width: number; height: number }): Box {
  const box = startBox(area, cover);
  const left = Math.max(0, box.left);
  const top = Math.max(0, box.top);
  const width = Math.min(screen.width, box.left + box.width) - left;
  const height = Math.min(screen.height, box.top + box.height) - top;
  if (width < MIN_TOUCH || height < MIN_TOUCH) return { left: 0, top: 0, width: screen.width, height: screen.height };
  return { left, top, width, height };
}

/**
 * A start button the booth draws itself: where the picture puts it, moved back onto the screen where the picture
 * hangs over the edge there (and no bigger than the screen), so that all of it shows on a tablet of any shape.
 */
export function shownBox(area: StartArea, cover: Box, screen: { width: number; height: number }): Box {
  const box = startBox(area, cover);
  const width = Math.min(box.width, screen.width);
  const height = Math.min(box.height, screen.height);
  return { left: between(box.left, 0, screen.width - width), top: between(box.top, 0, screen.height - height), width, height };
}

/**
 * How big the words on a drawn start button are, in pixels: as big as its height takes, and smaller where the words
 * would not fit across. The headline type is about 0.62 of its size wide per letter.
 */
export function startFontSize(box: { width: number; height: number }, text: string): number {
  const across = (box.width * 0.84) / (Math.max(3, text.length) * 0.62);
  return Math.round(Math.max(10, Math.min(box.height * 0.42, across)));
}

/**
 * The welcome screen as saved by the franchise, with every gap and every value it cannot use replaced by the
 * default. A picture or video background without its file (or with a file of the other kind) falls back to the
 * theme. The file is kept for the other backgrounds too, so that switching back in the dashboard finds it again.
 */
export function completeWelcome(saved: unknown, preview = false): WelcomeSettings {
  const fallback = DEFAULT_SETTINGS.welcome;
  const source = isObject(saved) ? saved : {};
  const media = mediaAddress(source.media, preview);
  const background = shownBackground(oneOf(source.background, BACKGROUNDS, fallback.background), media);
  const veil = Number(source.veil);
  const start = fitStart({ x: source.startX, y: source.startY, w: source.startW, h: source.startH });
  // A design of one's own is its picture or video: without the file there is no design to put the button on.
  const custom = oneOf(source.layout, LAYOUTS, fallback.layout) === 'custom' && (background === 'image' || background === 'video');
  return {
    background,
    color: hex(source.color, fallback.color),
    media,
    veil: Number.isFinite(veil) ? Math.round(Math.min(MAX_VEIL, Math.max(0, veil))) : fallback.veil,
    ink: source.ink === 'light' ? 'light' : 'dark',
    align: oneOf(source.align, ALIGNS, fallback.align),
    place: oneOf(source.place, PLACES, fallback.place),
    label: words(source.label, fallback.label, 60),
    button: words(source.button, fallback.button, 24) || fallback.button,
    ribbon: typeof source.ribbon === 'boolean' ? source.ribbon : fallback.ribbon,
    prints: typeof source.prints === 'boolean' ? source.prints : fallback.prints,
    layout: custom ? 'custom' : 'template',
    startX: start.x,
    startY: start.y,
    startW: start.w,
    startH: start.h,
    startShown: source.startShown === true,
    startColor: hex(source.startColor, fallback.startColor),
    startInk: hex(source.startInk, fallback.startInk),
  };
}

/** The colour of the veil over a picture or video: it darkens under light words and lightens under dark ones. */
export function veilColor(welcome: Pick<WelcomeSettings, 'background' | 'veil' | 'ink'>): string | null {
  if ((welcome.background !== 'image' && welcome.background !== 'video') || welcome.veil <= 0) return null;
  const alpha = (Math.min(MAX_VEIL, welcome.veil) / 100).toFixed(2);
  return welcome.ink === 'light' ? `rgb(0 0 0 / ${alpha})` : `rgb(255 255 255 / ${alpha})`;
}

/** The dashboard's preview of the welcome screen is the booth itself, in a frame, told what to show by message. */
export const PREVIEW_ADDRESS = '?pratinjau=sambutan';
export const PREVIEW_MESSAGE = 'welcome-preview';
/** Sent by the preview once it can take its first message. */
export const PREVIEW_READY = 'welcome-preview-ready';
/** Sent by the preview when the start area was dragged or resized in it: { type, x, y, w, h }. */
export const PREVIEW_START = 'welcome-preview-start';

/** What the dashboard sends: the franchise's settings being edited, and the name the screen falls back to. */
export interface WelcomePreviewMessage {
  type: typeof PREVIEW_MESSAGE;
  outlet: unknown;
  franchise: string;
  platform?: unknown;
  /** The start area of a design of the franchise's own may be dragged in the preview. */
  editStart?: boolean;
}

// The tablet keeps the one file its welcome screen needs, so the screen looks the same without internet. Not named
// booth-…: the service worker deletes those caches on every new version of the app.
const CACHE = 'welcome-media-v1';

// Downloads under way, by address: the welcome screen coming back (after a guest) while a big video is still on its
// way waits for that download instead of starting a second one.
const downloads = new Map<string, Promise<Blob | null>>();
// The file the welcome screen wants now. A download of an earlier one that ends later is not kept, and does not push
// the current one out of the tablet's copy.
let wanted = '';

/** Forgets the kept file, e.g. when the tablet stops serving its franchise. */
export async function forgetWelcomeFile(): Promise<void> {
  wanted = '';
  if (typeof caches === 'undefined') return;
  await caches.delete(CACHE).catch(() => undefined);
}

/** The file at `address`, from the tablet's own copy when it has one, otherwise downloaded and kept. null when neither works. */
export function welcomeFile(address: string): Promise<Blob | null> {
  if (!address || typeof caches === 'undefined') return Promise.resolve(null);
  wanted = address;
  const running = downloads.get(address);
  if (running) return running;
  const download = fetchAndKeep(address).finally(() => downloads.delete(address));
  downloads.set(address, download);
  return download;
}

async function fetchAndKeep(address: string): Promise<Blob | null> {
  const cache = await caches.open(CACHE).catch(() => null);
  const kept = await cache?.match(address).catch(() => undefined);
  if (kept) {
    const blob = await kept.blob().catch(() => null);
    if (blob) return blob;
  }
  let blob: Blob;
  try {
    const response = await fetch(address, { mode: 'cors', credentials: 'omit' });
    if (!response.ok) return null;
    blob = await response.blob();
  } catch {
    return null;
  }
  if (cache && wanted === address) {
    try {
      await cache.put(address, new Response(blob, { headers: { 'Content-Type': blob.type } }));
      // Only the current file stays: one replaced in the dashboard is not kept on every tablet forever.
      for (const request of await cache.keys()) if (request.url !== address) await cache.delete(request);
    } catch {
      // No room for a copy (the tablet's storage is full): shown all the same, and downloaded again next time.
    }
  }
  return blob;
}

/**
 * What this page changed on the welcome screen (it loaded `base` and made `mine`), over what is saved at this moment
 * (`now`): another tab or admin may have saved since the page loaded. Behind the words, only a change that shows
 * counts. A page opened long ago never brings back a file that was replaced (and removed) meanwhile, and a page that
 * shows no file of its own never takes away the one another admin saved: its file only comes along when the page
 * shows it (picked there, or shown again there). Behind the theme or a colour the file is only kept for going back
 * to: the page's choice of it (none, after "Kembalikan ke tampilan bawaan") counts only when nobody changed the file
 * meanwhile, and never takes away one that shows.
 */
export function mergeWelcome(mine: WelcomeSettings, base: WelcomeSettings, now: WelcomeSettings): WelcomeSettings {
  const next: WelcomeSettings = { ...now };
  const changed = (key: keyof WelcomeSettings) => mine[key] !== base[key];
  // A picture or video without a file shows the theme: picking one and choosing no file changes nothing that shows.
  const shown = shownBackground(mine.background, mine.media);
  const switched = shown !== shownBackground(base.background, base.media);
  if (shown === 'image' || shown === 'video') {
    if (switched || changed('media')) {
      next.background = mine.background;
      next.media = mine.media;
    }
  } else {
    if (switched) next.background = shown;
    if (changed('media') && now.media === base.media && (next.background === 'theme' || next.background === 'color')) next.media = mine.media;
  }
  // Otherwise what shows behind the words is as the page loaded it, and stays as it is saved now.
  for (const key of Object.keys(mine) as (keyof WelcomeSettings)[]) {
    if (key !== 'background' && key !== 'media' && changed(key)) (next as unknown as Record<string, unknown>)[key] = mine[key];
  }
  return next;
}

/** When a download that failed is tried again, counted from the failure before; then every 15 minutes. */
const RETRY_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000];

/**
 * What the welcome screen can show for its file right now: the tablet's own copy (as a blob: address), or the web
 * address when no copy can be kept, or '' while the first copy downloads and when there is no internet and
 * nothing kept (the theme's canvas shows meanwhile). The file is downloaded once, not streamed and kept twice.
 * A download that fails (the internet dropped halfway) is tried again as soon as the tablet is back online, and every
 * so often after that (the Wi-Fi may stay connected while the internet behind it is down, and then the browser never
 * says it is back), so a quiet booth does not wait for its next guest to show the file.
 * `keep` false (the dashboard's preview): straight from the web, so the browser's own booth copy is left alone.
 */
export function useWelcomeMedia(address: string, keep = true): string {
  const local = address.startsWith('blob:') || !keep;
  const [shown, setShown] = useState(local ? address : '');
  useEffect(() => {
    if (!address || local) {
      setShown(address);
      return;
    }
    let alive = true;
    let made = '';
    let busy = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setShown('');
    const attempt = () => {
      if (!alive || made || busy) return;
      busy = true;
      clearTimeout(timer);
      void welcomeFile(address).then((blob) => {
        busy = false;
        if (!alive || made) return;
        if (blob) {
          made = URL.createObjectURL(blob);
          setShown(made);
          return;
        }
        if (navigator.onLine) setShown(address);
        timer = setTimeout(attempt, RETRY_AFTER_MS[Math.min(tries++, RETRY_AFTER_MS.length - 1)]);
      });
    };
    attempt();
    window.addEventListener('online', attempt);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('online', attempt);
      if (made) URL.revokeObjectURL(made);
    };
  }, [address, local]);
  return shown;
}
