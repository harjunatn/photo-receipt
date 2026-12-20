import { subscriptionState, type Subscription } from '../lib/cloud/shared';

/** A package that ends within this long is shown as a warning instead of a quiet line. */
export const PACKAGE_WARN_MS = 3 * 86_400_000;

export interface PackageNote {
  /** quiet: plain information · warn: ends soon · err: the booth is not taking guests. */
  tone: 'quiet' | 'warn' | 'err';
  text: string;
}

/** "19 Jan 2027, 11.30", in the tablet's own time zone unless one is given. */
export function formatPackageEnd(iso: string, timeZone?: string): string {
  return new Date(iso).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  });
}

/**
 * What the connection card says about this booth's own package. Null for a franchise whose booths do not
 * run on packages, and while the franchise is stopped by the platform owner (the card says that itself).
 */
export function boothPackageNote(subscription: Subscription | null, now: Date = new Date(), timeZone?: string): PackageNote | null {
  if (!subscription?.perBooth) return null;
  const state = subscriptionState(subscription, now);
  if (state === 'expired') {
    return {
      tone: 'err',
      text: 'Paket langganan booth ini belum aktif atau sudah berakhir, jadi booth tidak menerima tamu. Aktifkan dari dashboard (menu Booth Saya), lalu tekan Sinkronkan sekarang.',
    };
  }
  if (state !== 'active' || !subscription.boothUntil) return null;
  const text = `Paket langganan booth ini aktif sampai ${formatPackageEnd(subscription.boothUntil, timeZone)}.`;
  return Date.parse(subscription.boothUntil) - now.getTime() <= PACKAGE_WARN_MS
    ? { tone: 'warn', text: `${text} Perpanjang dari dashboard (menu Booth Saya).` }
    : { tone: 'quiet', text };
}
