import { useEffect, useState } from 'preact/hooks';
import { DEFAULT_SETTINGS, type WelcomeAlign, type WelcomeBackground, type WelcomePlace, type WelcomeSettings } from './settings';

const BACKGROUNDS: WelcomeBackground[] = ['theme', 'color', 'image', 'video'];
const ALIGNS: WelcomeAlign[] = ['left', 'center', 'right'];
const PLACES: WelcomePlace[] = ['top', 'middle', 'bottom'];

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
  return {
    background,
    color: typeof source.color === 'string' && /^#[0-9a-f]{6}$/i.test(source.color.trim()) ? source.color.trim().toLowerCase() : fallback.color,
    media,
    veil: Number.isFinite(veil) ? Math.round(Math.min(MAX_VEIL, Math.max(0, veil))) : fallback.veil,
    ink: source.ink === 'light' ? 'light' : 'dark',
    align: oneOf(source.align, ALIGNS, fallback.align),
    place: oneOf(source.place, PLACES, fallback.place),
    label: words(source.label, fallback.label, 60),
    button: words(source.button, fallback.button, 24) || fallback.button,
    ribbon: typeof source.ribbon === 'boolean' ? source.ribbon : fallback.ribbon,
    prints: typeof source.prints === 'boolean' ? source.prints : fallback.prints,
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

/** What the dashboard sends: the franchise's settings being edited, and the name the screen falls back to. */
export interface WelcomePreviewMessage {
  type: typeof PREVIEW_MESSAGE;
  outlet: unknown;
  franchise: string;
  platform?: unknown;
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
