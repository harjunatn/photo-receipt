import { describe, expect, it } from 'vitest';
import { applyRemote, boothTitle, completeOutlet, forNewPairing, newShareCode, outletFromSettings, ribbonText, shareUrl } from '../src/lib/cloud/shared';
import { boomerangMode, DEFAULT_SETTINGS, hasOwnAccent } from '../src/lib/settings';
import {
  compactRupiah,
  dayKey,
  daysBack,
  deviceState,
  groupTotals,
  niceCeiling,
  printerLine,
  recentProblem,
  seriesByDay,
  total,
  type StatRow,
} from '../src/dashboard/stats';

function row(day: string, device: string, method: StatRow['method'], sessions: number, revenue: number): StatRow {
  return { day, device_id: device, device_name: device, method, sessions, prints: sessions, revenue };
}

describe('applyRemote', () => {
  it('changes nothing while the owner has not saved anything in the dashboard', () => {
    expect(applyRemote(DEFAULT_SETTINGS, {}, null)).toEqual(DEFAULT_SETTINGS);
    expect(applyRemote(DEFAULT_SETTINGS, null, null)).toEqual(DEFAULT_SETTINGS);
  });

  it('offers the standard frames when the dashboard has not chosen any for the device', () => {
    const local = structuredClone(DEFAULT_SETTINGS);
    local.frames.active = ['film'];
    expect(applyRemote(local, {}, null).frames.active).toEqual(DEFAULT_SETTINGS.frames.active);
  });

  it('takes prices, payment and logo from the dashboard but leaves the tablet its own printer, camera and PIN', () => {
    const local = structuredClone(DEFAULT_SETTINGS);
    local.printer.transport = 'bluetooth';
    local.admin.pin = '9999';
    local.session.countdownSec = 8;
    const outlet = outletFromSettings(DEFAULT_SETTINGS);
    outlet.brand.title = 'SENJA BOOTH';
    outlet.brand.accent = '#225588';
    outlet.receipt.logo = 'data:image/png;base64,AAAA';
    outlet.packages = [{ id: 'a', name: 'Satu', description: '', price: 20000, prints: 1, active: true }];
    outlet.payment.cash = false;

    const next = applyRemote(local, outlet, ['film', 'klasik']);
    expect(next.brand.title).toBe('SENJA BOOTH');
    expect(next.brand.accent).toBe('#225588');
    expect(next.packages).toEqual(outlet.packages);
    expect(next.payment.cash).toBe(false);
    expect(next.receipt.logo).toBe('data:image/png;base64,AAAA');
    expect(next.session.countdownSec).toBe(8);
    expect(next.frames.active).toEqual(['film', 'klasik']);
    expect(next.printer.transport).toBe('bluetooth');
    expect(next.admin.pin).toBe('9999');
  });

  it('leaves the receipt texts to each tablet, also when an outlet saved earlier still carries them', () => {
    const local = structuredClone(DEFAULT_SETTINGS);
    local.receipt.title = 'HELLO VIOREN';
    local.receipt.quotes = ['Kutipan booth ini'];
    const older = { receipt: { ...DEFAULT_SETTINGS.receipt, title: 'PUSAT', quotes: ['Kutipan pusat'], logo: 'data:image/png;base64,BBBB' } };
    const next = applyRemote(local, older, null);
    expect(next.receipt.title).toBe('HELLO VIOREN');
    expect(next.receipt.quotes).toEqual(['Kutipan booth ini']);
    expect(next.receipt.logo).toBe('data:image/png;base64,BBBB');
    // What the dashboard saves holds only the logo of the receipt.
    expect(Object.keys(outletFromSettings(local).receipt)).toEqual(['logo']);
    expect(Object.keys(completeOutlet(older, outletFromSettings(DEFAULT_SETTINGS)).receipt)).toEqual(['logo']);
  });

  it('keeps the tablet working when the dashboard sends damaged data', () => {
    const next = applyRemote(DEFAULT_SETTINGS, { packages: [{ name: 'tanpa harga' }], payment: { cash: 'ya' }, brand: 'x' }, [7, 'film']);
    expect(next).toEqual({ ...DEFAULT_SETTINGS, frames: { active: ['film'] } });
  });

  it('does not alter the settings it was given', () => {
    const before = structuredClone(DEFAULT_SETTINGS);
    applyRemote(DEFAULT_SETTINGS, { brand: { title: 'LAIN' } }, ['film']);
    expect(DEFAULT_SETTINGS).toEqual(before);
  });
});

describe('the platform line at the bottom of a receipt', () => {
  it('is the platform\'s, and is left off when the server sends it empty for this tablet\'s franchise', () => {
    const shown = applyRemote(DEFAULT_SETTINGS, {}, null, { name: 'jepretin', watermark: 'didukung oleh jepretin', receiptLine: '@jepretin' });
    expect(shown.platform.receiptLine).toBe('@jepretin');
    // Switched off for the franchise: the line is empty, the rest of the platform's marks stay.
    const hidden = applyRemote(shown, {}, null, { name: 'jepretin', watermark: 'didukung oleh jepretin', receiptLine: '' });
    expect(hidden.platform).toMatchObject({ name: 'jepretin', watermark: 'didukung oleh jepretin', receiptLine: '' });
    // A server that says nothing about the line leaves the built-in one, as before.
    expect(applyRemote(DEFAULT_SETTINGS, {}, null, { name: 'jepretin' }).platform.receiptLine).toBe(DEFAULT_SETTINGS.platform.receiptLine);
  });
});

describe('the name a booth shows', () => {
  const settings = (title: string) => ({ brand: { ...DEFAULT_SETTINGS.brand, title }, platform: { ...DEFAULT_SETTINGS.platform, name: 'jepretin' } });

  it('is the platform name while the tablet is not paired, whatever name it still remembers', () => {
    expect(boothTitle(settings(''), null)).toBe('jepretin');
    expect(boothTitle(settings('Kopi Senja'), null)).toBe('jepretin');
  });

  it('is the outlet name of its franchise once paired, or the franchise name while none is set', () => {
    expect(boothTitle(settings('Kopi Senja'), 'PT Senja')).toBe('Kopi Senja');
    expect(boothTitle(settings('  '), 'PT Senja')).toBe('PT Senja');
    // Just paired: the franchise's name has not arrived yet.
    expect(boothTitle(settings(''), '')).toBe('jepretin');
  });

  it('writes the outlet\'s own line along the welcome ribbon, long enough to fill it', () => {
    const text = ribbonText('Aesthetic in Every Snap.');
    expect(text.startsWith('AESTHETIC IN EVERY SNAP  •  AESTHETIC IN EVERY SNAP  •  ')).toBe(true);
    expect(text.length).toBeGreaterThanOrEqual(240);
    // A long line is not cut short, and an empty one leaves the ribbon without words.
    expect(ribbonText('Foto seru, langsung tercetak ala struk belanja')).toContain('FOTO SERU, LANGSUNG TERCETAK ALA STRUK BELANJA  •  ');
    expect(ribbonText('   ')).toBe('');
  });

  it('follows the theme\'s colour until the outlet picks an accent of its own', () => {
    expect(hasOwnAccent(DEFAULT_SETTINGS.brand.accent)).toBe(false);
    expect(hasOwnAccent(' #C2552D ')).toBe(false);
    expect(hasOwnAccent('#0235fe')).toBe(true);
  });

  it('has no built-in outlet name that could show up at another franchise', () => {
    expect(DEFAULT_SETTINGS.brand.title).toBe('');
    const { platform, ...outlet } = DEFAULT_SETTINGS;
    expect(JSON.stringify(outlet).toLowerCase()).not.toContain('snaply');
    // The platform's own name is meant to be seen at every franchise (the owner chose Hello Snaply as its default).
    expect(platform).toMatchObject({ name: 'Hello Snaply', watermark: 'didukung oleh Hello Snaply', receiptLine: 'in collaboration with @hellosnaply' });
  });
});

describe('the receipt title', () => {
  it('follows the outlet name until the tablet chooses its own', () => {
    const outlet = { brand: { title: 'Kopi Senja' } };
    expect(applyRemote(DEFAULT_SETTINGS, outlet, null).receipt.title).toBe('KOPI SENJA');
    // A tablet set up with an earlier version still carries that version's sample title.
    const older = structuredClone(DEFAULT_SETTINGS);
    older.receipt.title = 'HELLO SNAPLY';
    expect(applyRemote(older, outlet, null).receipt.title).toBe('KOPI SENJA');
    const own = structuredClone(DEFAULT_SETTINGS);
    own.receipt.title = 'BOOTH LANTAI 2';
    expect(applyRemote(own, outlet, null).receipt.title).toBe('BOOTH LANTAI 2');
  });

  it('stays as it is while the outlet has no name', () => {
    expect(applyRemote(DEFAULT_SETTINGS, { brand: { title: ' ' } }, null).receipt.title).toBe(DEFAULT_SETTINGS.receipt.title);
  });
});

describe('pairing a tablet', () => {
  const used = () => {
    const local = applyRemote(
      DEFAULT_SETTINGS,
      {
        brand: { title: 'Kopi Senja', accent: '#112233' },
        receipt: { logo: 'data:image/png;base64,AAAA' },
        packages: [{ id: 'a', name: 'Paket Senja', description: '', price: 99000, prints: 1, active: true }],
        payment: { cashConfirm: false },
        share: { printQr: false },
        welcome: { background: 'video', media: 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/senja.mp4', label: 'Kopi Senja' },
      },
      ['film'],
    );
    local.printer.paperWidth = 80;
    local.admin.pin = '4321';
    local.receipt.quotes = ['Kutipan tablet ini'];
    return local;
  };

  it('drops what the previous franchise decided, so none of it shows at the next one', () => {
    const next = forNewPairing(used());
    expect(next.brand).toEqual(DEFAULT_SETTINGS.brand);
    expect(next.packages).toEqual(DEFAULT_SETTINGS.packages);
    expect(next.payment).toEqual(DEFAULT_SETTINGS.payment);
    expect(next.share).toEqual(DEFAULT_SETTINGS.share);
    expect(next.frames).toEqual(DEFAULT_SETTINGS.frames);
    expect(next.welcome).toEqual(DEFAULT_SETTINGS.welcome);
    expect(next.receipt.logo).toBe(DEFAULT_SETTINGS.receipt.logo);
    expect(next.receipt.title).toBe(DEFAULT_SETTINGS.receipt.title);
    expect(JSON.stringify(next)).not.toContain('Senja');
    expect(JSON.stringify(next)).not.toContain('senja');
  });

  it('keeps what belongs to the tablet itself, also a receipt title it chose', () => {
    const next = forNewPairing(used());
    expect(next.printer.paperWidth).toBe(80);
    expect(next.admin.pin).toBe('4321');
    expect(next.receipt.quotes).toEqual(['Kutipan tablet ini']);
    const own = used();
    own.receipt.title = 'BOOTH LANTAI 2';
    expect(forNewPairing(own).receipt.title).toBe('BOOTH LANTAI 2');
  });

  it('then takes the name of the new franchise', () => {
    const next = applyRemote(forNewPairing(used()), { brand: { title: 'Foto Budi' } }, null);
    expect(next.brand.title).toBe('Foto Budi');
    expect(next.receipt.title).toBe('FOTO BUDI');
  });
});

describe('guest downloads', () => {
  it('makes unguessable codes the server accepts', () => {
    const codes = new Set(Array.from({ length: 500 }, () => newShareCode()));
    expect(codes.size).toBe(500);
    for (const code of codes) expect(code).toMatch(/^[a-z0-9]{12}$/);
  });

  it('points the QR code at the download page of the same app', () => {
    expect(shareUrl('abc234defg56', { origin: 'https://booth.vercel.app', pathname: '/' })).toBe('https://booth.vercel.app/#s/abc234defg56');
  });

  it('print their QR code on the receipt unless the franchise turned that off in the dashboard', () => {
    expect(DEFAULT_SETTINGS.share.printQr).toBe(true);
    // A franchise that never saved its settings, or whose saved settings lack the switch, keeps it on.
    expect(applyRemote(DEFAULT_SETTINGS, {}, null).share.printQr).toBe(true);
    expect(applyRemote(DEFAULT_SETTINGS, { brand: { title: 'Booth Budi' } }, null).share.printQr).toBe(true);
    expect(completeOutlet({ brand: { title: 'Booth Budi' } }, outletFromSettings(DEFAULT_SETTINGS)).share.printQr).toBe(true);
    // Only an explicit choice turns it off, and a damaged value does not.
    expect(applyRemote(DEFAULT_SETTINGS, { share: { printQr: false } }, null).share.printQr).toBe(false);
    expect(applyRemote(DEFAULT_SETTINGS, { share: { printQr: 'tidak' } }, null).share.printQr).toBe(true);
    const off = applyRemote(DEFAULT_SETTINGS, { share: { printQr: false } }, null);
    expect(applyRemote(off, { share: { printQr: true } }, null).share.printQr).toBe(true);
  });

  it('are always made: the old switch that turned them off entirely no longer does anything', () => {
    // Saved before the switch only decided the printing; such a franchise still prints the QR code.
    const old = applyRemote(DEFAULT_SETTINGS, { share: { enabled: false } }, null);
    expect(old.share).toEqual({ printQr: true, boomerang: 'frame' });
  });

  it('put the boomerang inside the frame unless the franchise chose a separate step at the end', () => {
    expect(boomerangMode(DEFAULT_SETTINGS)).toBe('frame');
    expect(boomerangMode(applyRemote(DEFAULT_SETTINGS, {}, null))).toBe('frame');
    expect(boomerangMode(applyRemote(DEFAULT_SETTINGS, { share: { boomerang: 'end' } }, null))).toBe('end');
    // A value this version does not know falls back to the frame.
    expect(boomerangMode(applyRemote(DEFAULT_SETTINGS, { share: { boomerang: 'layar penuh' } }, null))).toBe('frame');
    expect(boomerangMode(applyRemote(DEFAULT_SETTINGS, { share: { boomerang: 7 } }, null))).toBe('frame');
    const end = applyRemote(DEFAULT_SETTINGS, { share: { boomerang: 'end' } }, null);
    expect(boomerangMode(applyRemote(end, { share: { boomerang: 'frame' } }, null))).toBe('frame');
  });
});

describe('staff confirmation of cash and static QRIS', () => {
  it('is asked for unless the franchise switched it off, also for settings saved before the switch existed', () => {
    expect(DEFAULT_SETTINGS.payment).toMatchObject({ cashConfirm: true, qrisConfirm: true });
    const older = { payment: { qris: true, qrisAuto: false, qrisImage: '', cash: true, voucher: true } };
    expect(applyRemote(DEFAULT_SETTINGS, older, null).payment).toMatchObject({ cashConfirm: true, qrisConfirm: true });
    expect(completeOutlet(older, outletFromSettings(DEFAULT_SETTINGS)).payment).toMatchObject({ cashConfirm: true, qrisConfirm: true });
  });

  it('follows the franchise for each way of paying on its own', () => {
    const next = applyRemote(DEFAULT_SETTINGS, { payment: { cashConfirm: false } }, null);
    expect(next.payment).toMatchObject({ cashConfirm: false, qrisConfirm: true });
    // A damaged value does not switch confirmation off.
    expect(applyRemote(DEFAULT_SETTINGS, { payment: { cashConfirm: 'tidak' } }, null).payment.cashConfirm).toBe(true);
  });
});

describe('completeOutlet', () => {
  it('falls back to the defaults for an outlet that was never saved', () => {
    const fallback = outletFromSettings(DEFAULT_SETTINGS);
    expect(completeOutlet({}, fallback)).toEqual(fallback);
    expect(completeOutlet({ brand: { title: 'X' } }, fallback).brand).toEqual({ ...fallback.brand, title: 'X' });
  });
});

describe('dashboard totals', () => {
  const rows = [
    row('2026-11-16', 'A', 'cash', 3, 45000),
    row('2026-11-16', 'B', 'qris', 2, 30000),
    row('2026-11-17', 'A', 'voucher', 4, 0),
    row('2026-11-17', 'A', 'qris', 1, 15000),
  ];

  it('adds up sessions and revenue, also when the server sends numbers as text', () => {
    expect(total(rows)).toEqual({ sessions: 10, prints: 10, revenue: 90000 });
    const asText = [{ ...rows[0], sessions: '3' as unknown as number, revenue: '45000' as unknown as number }];
    expect(total(asText).revenue).toBe(45000);
  });

  it('gives every requested day an entry, including days without sales', () => {
    const series = seriesByDay(rows, ['2026-11-15', '2026-11-16', '2026-11-17']);
    expect(series.map((point) => point.revenue)).toEqual([0, 75000, 15000]);
    expect(series[0].sessions).toBe(0);
  });

  it('ranks groups by revenue, then by sessions', () => {
    expect(groupTotals(rows, (r) => r.device_name).map((g) => g.key)).toEqual(['A', 'B']);
    expect(groupTotals(rows, (r) => r.method).map((g) => g.key)).toEqual(['cash', 'qris', 'voucher']);
  });

  it('lists the last days oldest first, across a month boundary', () => {
    expect(daysBack(3, new Date(2026, 10, 1, 9))).toEqual(['2026-10-30', '2026-10-31', '2026-11-01']);
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('rounds the chart scale up to 1, 2 or 5 times a power of ten', () => {
    expect(niceCeiling(0)).toBe(1);
    expect(niceCeiling(135000)).toBe(200000);
    expect(niceCeiling(200000)).toBe(200000);
    expect(niceCeiling(420000)).toBe(500000);
    expect(niceCeiling(730000)).toBe(1000000);
  });

  it('shortens rupiah for chart labels', () => {
    expect(compactRupiah(750)).toBe('Rp750');
    expect(compactRupiah(15000)).toBe('Rp15rb');
    expect(compactRupiah(1250000)).toBe('Rp1,3jt');
  });
});

describe('deviceState', () => {
  const now = Date.parse('2026-11-17T10:00:00Z');
  const base = { active: true, paired: true, pin_fails: 0, last_seen_at: '2026-11-17T09:59:30Z' };

  it('calls a tablet online only while it keeps reporting in', () => {
    expect(deviceState(base, now).label).toBe('Online');
    expect(deviceState({ ...base, last_seen_at: '2026-11-17T09:50:00Z' }, now).label).toBe('Offline');
  });

  it('explains why a tablet is not in use', () => {
    expect(deviceState({ ...base, paired: false, last_seen_at: null }, now).label).toBe('Belum dipasangkan');
    expect(deviceState({ ...base, pin_fails: 10 }, now).label).toBe('PIN terkunci');
    expect(deviceState({ ...base, active: false }, now).label).toBe('Nonaktif');
  });
});

describe('what the dashboard shows of a tablet\'s printer', () => {
  const NOW = Date.parse('2026-12-12T03:00:00Z');
  const HOUR = 3_600_000;

  it('names the printer and the kind of link next to its state', () => {
    expect(printerLine({ printer: 'connected', transport: 'bluetooth', device: 'RPP02N_BLE' })).toBe('terhubung · RPP02N_BLE · Bluetooth');
    // A tablet on an older version of the app reports only the state and the link.
    expect(printerLine({ printer: 'disconnected', transport: 'usb' })).toBe('belum terhubung · USB');
    expect(printerLine({})).toBe('—');
    expect(printerLine({ printer: 7, transport: ['usb'], device: { name: 'x' } })).toBe('—');
  });

  it('shows the latest print that broke off, with how far it got', () => {
    const problems = [
      { at: NOW - 2 * HOUR, kind: 'bluetooth', device: 'RPP02N_BLE', progress: 0.431, message: 'Printer Bluetooth tidak menerima data yang dikirim.', link: 'ff00 wn confirmed 100' },
      { at: NOW - 30 * HOUR, kind: 'bluetooth', device: 'RPP02N_BLE', progress: null, message: 'Printer terputus saat tidak sedang mencetak.' },
    ];
    expect(recentProblem({ problems }, NOW)).toEqual({
      at: '2026-12-12T01:00:00.000Z',
      text: 'terhenti di 43% · Printer Bluetooth tidak menerima data yang dikirim. (ff00 wn confirmed 100)',
    });
    expect(recentProblem({ problems: problems.slice(1) }, NOW)?.text).toBe('Printer terputus saat tidak sedang mencetak.');
  });

  it('leaves out a problem from more than a week ago, and anything that is not a problem report', () => {
    expect(recentProblem({ problems: [{ at: NOW - 8 * 24 * HOUR, progress: 0.5, message: 'lama' }] }, NOW)).toBeNull();
    expect(recentProblem({}, NOW)).toBeNull();
    for (const problems of [null, 'x', [], [null], [5], ['x'], [{ at: 'kemarin', message: 'x' }], [{ at: NOW, message: 7 }], [{ at: Infinity, message: 'x' }], [{ at: 1e300, message: 'x' }]]) {
      expect(recentProblem({ problems }, NOW)).toBeNull();
    }
  });
});
