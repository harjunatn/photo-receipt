import { describe, expect, it } from 'vitest';
import { addMonths, extendFrom } from '../src/dashboard/stats';
import { applyRemote, completePlatform, DEFAULT_PLATFORM, jakartaDay, offlineTooLong, subscriptionState } from '../src/lib/cloud/shared';
import { customFrameId, validLayout } from '../src/lib/receipt/custom';
import { detectFrame, hasSideBySide } from '../src/lib/receipt/detect';
import { activeFrames, customFramesStore, frameById, FRAMES, type FrameDef } from '../src/lib/receipt/frames';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

/** A frame picture: opaque everywhere (in the given colour), except the listed transparent holes. */
function picture(width: number, height: number, holes: { x: number; y: number; w: number; h: number }[], colour: [number, number, number] = [0, 0, 0]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) rgba.set([...colour, 255], i * 4);
  for (const hole of holes) {
    for (let y = hole.y; y < hole.y + hole.h; y++) {
      for (let x = hole.x; x < hole.x + hole.w; x++) rgba[(y * width + x) * 4 + 3] = 0;
    }
  }
  return rgba;
}

describe('finding the photo holes of an uploaded frame', () => {
  it('finds each transparent hole, in the order photos are taken: top to bottom, then left to right', () => {
    const holes = [
      { x: 110, y: 150, w: 80, h: 60 }, // bottom right
      { x: 10, y: 10, w: 180, h: 120 }, // top, full width
      { x: 10, y: 152, w: 80, h: 60 }, // bottom left, two pixels lower than its neighbour
    ];
    const found = detectFrame(picture(200, 240, holes), 200, 240);
    expect(found.slots).toEqual([holes[1], holes[2], holes[0]]);
    expect(found.print).toBe('ink');
  });

  it('ignores specks, thin gaps and a transparent background around the whole design', () => {
    const width = 200;
    const height = 200;
    const rgba = picture(width, height, [
      { x: 60, y: 60, w: 80, h: 60 }, // the photo
      { x: 20, y: 30, w: 4, h: 4 }, // a speck
      { x: 20, y: 150, w: 150, h: 3 }, // a thin line
    ]);
    // A transparent band all the way round the edge, as when the design does not fill the canvas.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (x < 6 || y < 6 || x >= width - 6 || y >= height - 6) rgba[(y * width + x) * 4 + 3] = 0;
      }
    }
    expect(detectFrame(rgba, width, height).slots).toEqual([{ x: 60, y: 60, w: 80, h: 60 }]);
  });

  it('keeps a hole that runs to the edge of the picture, like a full-width photo', () => {
    expect(detectFrame(picture(100, 300, [{ x: 0, y: 40, w: 100, h: 80 }]), 100, 300).slots).toEqual([{ x: 0, y: 40, w: 100, h: 80 }]);
  });

  it('keeps at most six photos, the largest ones', () => {
    const holes = Array.from({ length: 8 }, (_, i) => ({ x: 10, y: 10 + i * 60, w: i < 2 ? 40 : 80, h: 50 }));
    const found = detectFrame(picture(100, 500, holes), 100, 500);
    expect(found.slots).toHaveLength(6);
    expect(found.slots.every((slot) => slot.w === 80)).toBe(true);
  });

  it('finds nothing in a picture without transparency, e.g. a JPEG with white boxes', () => {
    expect(detectFrame(picture(100, 100, [], [255, 255, 255]), 100, 100).slots).toEqual([]);
  });

  it('suggests shading for artwork in colour or grey, and solid ink for black-and-white line art', () => {
    const hole = [{ x: 20, y: 20, w: 60, h: 40 }];
    expect(detectFrame(picture(100, 100, hole, [255, 255, 255]), 100, 100).print).toBe('ink');
    expect(detectFrame(picture(100, 100, hole, [230, 60, 120]), 100, 100).print).toBe('dither');
    expect(detectFrame(picture(100, 100, hole, [128, 128, 128]), 100, 100).print).toBe('dither');
  });
});

describe('photos side by side', () => {
  it('are noticed in an uploaded frame, so its maker can be told they print small', () => {
    const stacked = [
      { x: 10, y: 10, w: 180, h: 120 },
      { x: 10, y: 140, w: 180, h: 120 },
    ];
    expect(hasSideBySide(stacked)).toBe(false);
    expect(hasSideBySide([...stacked, { x: 100, y: 270, w: 90, h: 60 }, { x: 10, y: 272, w: 80, h: 60 }])).toBe(true);
    expect(hasSideBySide([])).toBe(false);
  });
});

describe('a frame layout from the server', () => {
  it('is used as it is when well formed, and refused when damaged', () => {
    const layout = { width: 1080, height: 2400, slots: [{ x: 60, y: 300, w: 960, h: 720 }], print: 'dither' };
    expect(validLayout(layout)).toEqual(layout);
    expect(validLayout({ ...layout, print: 'apa saja' })?.print).toBe('ink');
    expect(validLayout({ ...layout, slots: [] })).toBeNull();
    expect(validLayout({ ...layout, slots: Array(7).fill(layout.slots[0]) })).toBeNull();
    expect(validLayout({ ...layout, slots: [{ x: 0, y: 0, w: 0, h: 10 }] })).toBeNull();
    expect(validLayout({ ...layout, width: 'lebar' })).toBeNull();
    expect(validLayout(null)).toBeNull();
  });
});

describe('frames on a tablet', () => {
  const own: FrameDef = { id: customFrameId('abc'), name: 'Frame Sendiri', blurb: '1 foto', slots: [1], draw: () => undefined };

  it("offers the franchise's own frames alongside the built-in ones, in the dashboard's order", () => {
    customFramesStore.set([own]);
    expect(activeFrames([own.id, 'klasik']).map((frame) => frame.name)).toEqual(['Frame Sendiri', 'Klasik']);
    expect(frameById(own.id)).toBe(own);
    customFramesStore.set([]);
  });

  it('carries on with the built-in frames while its own have not arrived, or after one was deleted', () => {
    customFramesStore.set([]);
    expect(activeFrames([own.id, 'film']).map((frame) => frame.id)).toEqual(['film']);
    expect(activeFrames([own.id])).toEqual(FRAMES);
    expect(frameById(own.id)).toBe(FRAMES[0]);
  });
});

describe('subscription as a tablet counts it', () => {
  const noon = (day: string) => new Date(`${day}T05:00:00Z`);
  const paid = { active: true, paidUntil: '2026-11-20', graceDays: 7 };

  it('runs through the paid date, then the grace days, then stops', () => {
    expect(subscriptionState(paid, noon('2026-11-20'))).toBe('active');
    expect(subscriptionState(paid, noon('2026-11-21'))).toBe('grace');
    expect(subscriptionState(paid, noon('2026-11-27'))).toBe('grace');
    expect(subscriptionState(paid, noon('2026-11-28'))).toBe('expired');
    expect(subscriptionState({ ...paid, graceDays: 0 }, noon('2026-11-21'))).toBe('expired');
  });

  it('runs a booth on its own package to the minute it ends, whatever the franchise\'s date says', () => {
    const own = { active: true, paidUntil: null, graceDays: 7, perBooth: true, boothUntil: '2026-11-20T05:00:00+00:00' };
    expect(subscriptionState(own, new Date('2026-11-20T04:59:59Z'))).toBe('active');
    expect(subscriptionState(own, new Date('2026-11-20T05:00:00Z'))).toBe('expired');
    expect(subscriptionState({ ...own, boothUntil: null }, noon('2026-11-20'))).toBe('expired');
    expect(subscriptionState({ ...own, active: false }, new Date('2026-11-20T04:00:00Z'))).toBe('suspended');
    // What a tablet remembered before packages existed still counts the franchise's date.
    expect(subscriptionState({ ...paid, boothUntil: null }, noon('2026-11-20'))).toBe('active');
  });

  it('has no end without a date, is stopped at once when suspended, and runs before the first sync', () => {
    expect(subscriptionState({ active: true, paidUntil: null, graceDays: 7 }, noon('2099-01-01'))).toBe('active');
    expect(subscriptionState({ ...paid, active: false }, noon('2026-11-01'))).toBe('suspended');
    expect(subscriptionState(null)).toBe('active');
  });

  it('counts days in Jakarta, as the server does', () => {
    // 18:00 UTC is already the next day in Jakarta.
    expect(jakartaDay(new Date('2026-11-20T18:00:00Z'))).toBe('2026-11-21');
    expect(subscriptionState(paid, new Date('2026-11-20T16:59:00Z'))).toBe('active');
    expect(subscriptionState(paid, new Date('2026-11-20T17:01:00Z'))).toBe('grace');
  });
});

describe('extending a subscription', () => {
  it('counts from the current end while it has not passed, and from today when it has', () => {
    expect(extendFrom('2026-12-05', '2026-11-20', 1)).toBe('2027-01-05');
    expect(extendFrom('2026-11-01', '2026-11-20', 1)).toBe('2026-12-20');
    expect(extendFrom(null, '2026-11-20', 12)).toBe('2027-11-20');
  });

  it('keeps to the last day of a shorter month', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-10-31', 3)).toBe('2027-01-31');
  });
});

describe('platform settings', () => {
  it('fall back to the defaults for what was never saved or is unusable', () => {
    expect(completePlatform(null)).toEqual(DEFAULT_PLATFORM);
    expect(completePlatform({ name: '  ', graceDays: 'banyak' })).toMatchObject({ name: DEFAULT_PLATFORM.name, graceDays: 7 });
    expect(completePlatform({ name: 'Jepretin', watermark: '', receiptLine: '@jepretin.id', graceDays: 0 })).toEqual({
      name: 'Jepretin',
      watermark: '',
      receiptLine: '@jepretin.id',
      graceDays: 0,
      offlineHours: 0,
      wallet: DEFAULT_PLATFORM.wallet,
    });
    // The offline limit: whole hours up to 30 days, and none unless the owner sets one.
    expect(DEFAULT_PLATFORM.offlineHours).toBe(0);
    expect(completePlatform({ offlineHours: 24 }).offlineHours).toBe(24);
    for (const unusable of [-1, 1.5, '24', 721, null]) expect(completePlatform({ offlineHours: unusable }).offlineHours).toBe(0);
    // Titip saldo: DOKU's fee, the platform's fee and the days between payouts, each a whole number or its default.
    expect(DEFAULT_PLATFORM.wallet).toEqual({ dokuFee: 500, platformFee: 200, payoutDays: 7 });
    expect(completePlatform({ wallet: { dokuFee: 700, platformFee: 0, payoutDays: 14 } }).wallet).toEqual({ dokuFee: 700, platformFee: 0, payoutDays: 14 });
    expect(completePlatform({ wallet: { dokuFee: -1, platformFee: 199.5, payoutDays: '3' } }).wallet).toEqual(DEFAULT_PLATFORM.wallet);
    // The AI edit is switched on per franchise now; nothing of it is kept among the platform's settings.
    expect(completePlatform({ ai: { enabled: true, monthlyLimit: 50 } })).toEqual(DEFAULT_PLATFORM);
  });

  it('reach the tablet with the outlet settings, and stay as they were when not sent', () => {
    const next = applyRemote(DEFAULT_SETTINGS, {}, null, { name: 'Jepretin', watermark: 'oleh Jepretin', receiptLine: '@jepretin.id' });
    expect(next.platform).toEqual({ name: 'Jepretin', watermark: 'oleh Jepretin', receiptLine: '@jepretin.id', ai: false, offlineHours: 0 });
    expect(applyRemote(next, {}, null, { name: 'Jepretin', offlineHours: 48 }).platform.offlineHours).toBe(48);
    expect(applyRemote(next, {}, null).platform).toEqual(next.platform);
    // The server tells the tablet whether its own franchise has the AI edit; only then does it send the photos without their frame.
    expect(applyRemote(next, {}, null, { name: 'Jepretin', ai: { enabled: true } }).platform.ai).toBe(true);
    expect(applyRemote(next, {}, null, { name: 'Jepretin', ai: { enabled: false } }).platform.ai).toBe(false);
    expect(applyRemote(next, {}, null, { name: 'Jepretin', ai: { enabled: 'ya' } }).platform.ai).toBe(false);
    // A franchise's outlet settings cannot carry platform settings in with them.
    expect(applyRemote(DEFAULT_SETTINGS, { platform: { watermark: 'punyaku' } }, null).platform).toEqual(DEFAULT_SETTINGS.platform);
  });
});

describe('a new franchise', () => {
  it('prints its own name on receipts until a tablet sets a title of its own', () => {
    const fresh = applyRemote(DEFAULT_SETTINGS, { brand: { title: 'Booth Budi' } }, null);
    expect(fresh.brand.title).toBe('Booth Budi');
    expect(fresh.receipt.title).toBe('BOOTH BUDI');
    const chosen = structuredClone(DEFAULT_SETTINGS);
    chosen.receipt.title = 'HELLO VIOREN';
    expect(applyRemote(chosen, { brand: { title: 'Booth Budi' } }, null).receipt.title).toBe('HELLO VIOREN');
  });
});

describe('handing a new admin their account', () => {
  it('gives the dashboard link, the account and the booth app link in one text to paste', async () => {
    const { appLinks, handoverText } = await import('../src/lib/cloud/shared');
    // The links follow wherever the app itself is opened, without the query of the page they were made on.
    const links = appLinks({ origin: 'https://booth.contoh.id', pathname: '/' });
    expect(links).toEqual({ app: 'https://booth.contoh.id/', dashboard: 'https://booth.contoh.id/#dashboard', finance: 'https://booth.contoh.id/#finance' });
    expect(appLinks({ origin: 'https://contoh.id', pathname: '/booth/' }).dashboard).toBe('https://contoh.id/booth/#dashboard');
    expect(handoverText({ email: 'budi@contoh.id', password: 'abcd-efgh-234' }, links)).toBe(
      [
        'Dashboard: https://booth.contoh.id/#dashboard',
        'Email: budi@contoh.id',
        'Password sementara: abcd-efgh-234',
        '',
        'Aplikasi booth (dibuka di tablet): https://booth.contoh.id/',
        '',
        'Saat pertama masuk ke dashboard, kamu diminta membuat password sendiri.',
      ].join('\n'),
    );
  });

  it('gives finance staff only the page they work on', async () => {
    const { appLinks, financeHandoverText } = await import('../src/lib/cloud/shared');
    const text = financeHandoverText({ email: 'rina@contoh.id', password: 'abcd-efgh-234' }, appLinks({ origin: 'https://booth.contoh.id', pathname: '/' }));
    expect(text).toBe(
      ['Halaman keuangan: https://booth.contoh.id/#finance', 'Email: rina@contoh.id', 'Password sementara: abcd-efgh-234', '', 'Saat pertama masuk, kamu diminta membuat password sendiri.'].join('\n'),
    );
    expect(text).not.toContain('#dashboard');
  });
});

describe('a tablet out of reach of the dashboard', () => {
  const HOUR = 3_600_000;
  const now = Date.parse('2026-12-20T10:00:00+07:00');

  it('keeps taking guests while no limit is set, however long it has been', () => {
    expect(offlineTooLong(now - 400 * HOUR, 0, now)).toBe(false);
  });

  it('stops once the limit has passed, and not a moment before', () => {
    expect(offlineTooLong(now - 24 * HOUR, 24, now)).toBe(false);
    expect(offlineTooLong(now - 24 * HOUR - 1, 24, now)).toBe(true);
    expect(offlineTooLong(now - 1000, 24, now)).toBe(false);
  });

  it('is not held to the limit before the server has answered it once, or when its clock was set back', () => {
    expect(offlineTooLong(null, 24, now)).toBe(false);
    expect(offlineTooLong(now + 5 * HOUR, 24, now)).toBe(false);
  });
});
