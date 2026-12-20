import { describe, expect, it } from 'vitest';
import { boothPackageNote, formatPackageEnd, PACKAGE_WARN_MS } from '../src/admin/boothPackage';
import type { Subscription } from '../src/lib/cloud/shared';

const NOW = new Date('2027-01-10T03:00:00Z');
const after = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const perBooth = (boothUntil: string | null, more: Partial<Subscription> = {}): Subscription => ({
  active: true,
  paidUntil: null,
  graceDays: 3,
  perBooth: true,
  boothUntil,
  ...more,
});
const note = (subscription: Subscription | null) => boothPackageNote(subscription, NOW, 'Asia/Jakarta');

describe('the note about a booth\u2019s own package', () => {
  it('writes the end as day, short month, year and time', () => {
    expect(formatPackageEnd('2027-01-19T04:30:00Z', 'Asia/Jakarta')).toBe('19 Jan 2027, 11.30');
  });

  it('says nothing for a franchise whose booths do not run on packages', () => {
    expect(note(null)).toBeNull();
    expect(note({ active: true, paidUntil: '2027-01-01', graceDays: 3 })).toBeNull();
    expect(note({ active: true, paidUntil: '2020-01-01', graceDays: 0, perBooth: false, boothUntil: after(86_400_000) })).toBeNull();
  });

  it('is a quiet line while the package has more than three days left', () => {
    const end = after(PACKAGE_WARN_MS + 60_000);
    expect(note(perBooth(end))).toEqual({
      tone: 'quiet',
      text: `Paket langganan booth ini aktif sampai ${formatPackageEnd(end, 'Asia/Jakarta')}.`,
    });
  });

  it('becomes a warning that says where to renew once three days or less are left', () => {
    for (const left of [PACKAGE_WARN_MS, 86_400_000, 60_000]) {
      const end = after(left);
      expect(note(perBooth(end))).toEqual({
        tone: 'warn',
        text: `Paket langganan booth ini aktif sampai ${formatPackageEnd(end, 'Asia/Jakarta')}. Perpanjang dari dashboard (menu Booth Saya).`,
      });
    }
  });

  it('says the booth takes no guests when there is no package or it ran out', () => {
    for (const end of [null, after(-1), after(-30 * 86_400_000), after(0)]) {
      const result = note(perBooth(end));
      expect(result?.tone).toBe('err');
      expect(result?.text).toContain('belum aktif atau sudah berakhir');
      expect(result?.text).toContain('menu Booth Saya');
    }
  });

  it('does not look at the franchise\u2019s own date', () => {
    const end = after(10 * 86_400_000);
    // Long past its franchise date, without grace: still running, because the booth's package is.
    expect(note(perBooth(end, { paidUntil: '2020-01-01', graceDays: 0 }))?.tone).toBe('quiet');
    // A franchise date far ahead does not keep a booth without a package running.
    expect(note(perBooth(null, { paidUntil: '2099-01-01' }))?.tone).toBe('err');
  });

  it('leaves a franchise stopped by the platform owner to the card\u2019s own sentence', () => {
    expect(note(perBooth(after(10 * 86_400_000), { active: false }))).toBeNull();
    expect(note(perBooth(null, { active: false }))).toBeNull();
  });
});
