import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyDeviceSettings, deviceSettingsOf } from '../src/lib/cloud/shared';
import { DEFAULT_SETTINGS, type Settings } from '../src/lib/settings';

/** Settings a booth has after staff set it up: Bluetooth printer on 58 mm paper, their own PIN, and so on. */
function setUpBooth(): Settings {
  const s = structuredClone(DEFAULT_SETTINGS);
  s.printer.transport = 'serial';
  s.printer.paperWidth = 58;
  s.printer.dots = 384;
  s.printer.cut = 'none';
  s.printer.raster.gamma = 1.6;
  s.printer.raster.dither = 'floyd-steinberg';
  s.session.countdownSec = 5;
  s.session.mirrorPhoto = true;
  s.storage.maxSessions = 300;
  s.admin.pin = '4321';
  s.receipt.title = 'HELLO VIOREN';
  s.receipt.quotes = ['Booth ini punya kutipannya sendiri.'];
  s.receipt.logo = 'data:image/png;base64,AAAA';
  return s;
}

describe('tablet settings kept with the device', () => {
  it('holds only what is set on the tablet, not what the dashboard decides', () => {
    const saved = deviceSettingsOf(setUpBooth());
    expect(Object.keys(saved).sort()).toEqual(['admin', 'news', 'printer', 'receipt', 'session', 'storage']);
    expect(saved.printer.transport).toBe('serial');
    expect(saved.admin.pin).toBe('4321');
    expect(saved.receipt.title).toBe('HELLO VIOREN');
    // The logo comes from the dashboard and can be large, so it is not part of the copy.
    expect(saved.receipt).not.toHaveProperty('logo');
  });

  it('gives a replacement tablet the printer, session, receipt text, history and PIN settings, and nothing else', () => {
    const fresh = structuredClone(DEFAULT_SETTINGS);
    fresh.brand.title = 'Dari dashboard';
    fresh.frames.active = ['film'];
    fresh.receipt.logo = 'data:image/png;base64,LOGO';
    const next = applyDeviceSettings(fresh, JSON.parse(JSON.stringify(deviceSettingsOf(setUpBooth()))));
    expect(deviceSettingsOf(next)).toEqual(deviceSettingsOf(setUpBooth()));
    expect(next.receipt.title).toBe('HELLO VIOREN');
    expect(next.receipt.logo).toBe('data:image/png;base64,LOGO');
    expect(next.brand.title).toBe('Dari dashboard');
    expect(next.frames.active).toEqual(['film']);
  });

  it('keeps the tablet usable when the saved copy is damaged or from an older version', () => {
    const fresh = structuredClone(DEFAULT_SETTINGS);
    expect(applyDeviceSettings(fresh, null)).toEqual(fresh);
    expect(applyDeviceSettings(fresh, 'rusak')).toEqual(fresh);
    const next = applyDeviceSettings(fresh, {
      printer: { transport: 'serial', dots: 'banyak' },
      session: 'x',
      admin: { pin: '' },
    });
    expect(next.printer.transport).toBe('serial');
    expect(next.printer.dots).toBe(DEFAULT_SETTINGS.printer.dots);
    expect(next.printer.raster).toEqual(DEFAULT_SETTINGS.printer.raster);
    expect(next.session).toEqual(DEFAULT_SETTINGS.session);
    // An empty or malformed PIN would lock staff out, so the tablet keeps its own.
    expect(next.admin.pin).toBe(DEFAULT_SETTINGS.admin.pin);
    expect(applyDeviceSettings(fresh, { admin: { pin: '12ab' } }).admin.pin).toBe(DEFAULT_SETTINGS.admin.pin);
  });
});

type Call = { name: string; args: Record<string, unknown> };

/** The project's database as the tablet sees it: one device, which may hold settings from an earlier tablet. */
function fakeServer(initial: unknown, outlet: unknown = {}) {
  const calls: Call[] = [];
  // `version` names the franchise's saved settings; like the real server, they are only sent to a tablet that does
  // not say it has them.
  const device = { settings: initial, name: 'Booth Pertama', version: 'v1' };
  let saveMissing = false;
  let pairs = 0;
  // A call that waits until the test lets it go, and what it then says (otherwise the usual answer).
  let held: { name: string; until: Promise<void>; answer?: unknown } | null = null;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const name = String(url).split('/').pop() ?? '';
      const args = JSON.parse(String(init.body)) as Record<string, unknown>;
      calls.push({ name, args });
      if (held?.name === name) {
        const wait = held;
        held = null;
        await wait.until;
        if (wait.answer) return json(wait.answer);
      }
      // Every pairing gets a token of its own; the one before it stops working.
      if (name === 'device_pair') return json({ token: `tok-${++pairs}`, id: 'dev-1', name: device.name, code: 'ABC123', settings: device.settings });
      if (name === 'device_sync') {
        const known = args.p_known === device.version;
        return json({ id: 'dev-1', name: device.name, frames: null, outlet_version: device.version, ...(known ? {} : { outlet }) });
      }
      if (name === 'device_save_settings') {
        // Before the new schema is run, the function does not exist yet.
        if (saveMissing) return json({ message: 'Could not find the function' }, 404);
        device.settings = args.p_settings;
        return json({ ok: true });
      }
      return json({ ok: true });
    }),
  );
  return {
    device,
    saves: () => calls.filter((call) => call.name === 'device_save_settings'),
    /** The pairing token each device_sync was sent with, in order. */
    syncs: () => calls.filter((call) => call.name === 'device_sync').map((call) => call.args.p_token),
    setSaveMissing: (missing: boolean) => {
      saveMissing = missing;
    },
    /** Holds the next call to a function (optionally answering something else); returns what lets it go. */
    holdNext(name: string, answer?: unknown) {
      let release = () => undefined as void;
      held = { name, until: new Promise<void>((resolve) => (release = resolve)), answer };
      return release;
    },
    holdSync(answer?: unknown) {
      return this.holdNext('device_sync', answer);
    },
  };
}

describe('a tablet backing up and taking over device settings', () => {
  beforeEach(() => {
    const memory = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => memory.set(k, v),
      removeItem: (k: string) => memory.delete(k),
    });
    vi.stubEnv('VITE_SUPABASE_URL', 'https://contoh.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'sb_publishable_test');
    vi.resetModules();
    // Photo uploads need IndexedDB, which these tests do not have.
    vi.doMock('../src/lib/cloud/upload', () => ({ pumpUploads: async () => undefined }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.doUnmock('../src/lib/cloud/upload');
  });

  async function freshTablet() {
    const { settingsStore } = await import('../src/lib/settings');
    const device = await import('../src/lib/cloud/device');
    /** Waits for the sync that pairing starts in the background, then runs one more. */
    const settle = async () => {
      for (let i = 0; i < 100; i++) {
        if (await device.syncNow()) return;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      throw new Error('The sync never finished.');
    };
    return { settingsStore, device, settle };
  }

  it('a replacement tablet paired with the same code works like the one before it', async () => {
    const server = fakeServer(JSON.parse(JSON.stringify(deviceSettingsOf(setUpBooth()))));
    const { settingsStore, device, settle } = await freshTablet();
    expect(settingsStore.get().admin.pin).toBe(DEFAULT_SETTINGS.admin.pin);

    await expect(device.pairDevice('ABC123', '111111')).resolves.toEqual({ error: '', restored: true, replaced: false });
    expect(deviceSettingsOf(settingsStore.get())).toEqual(deviceSettingsOf(setUpBooth()));
    await settle();
    // Nothing changed on the tablet, so nothing is sent back.
    expect(server.saves()).toHaveLength(0);
  });

  it('a device without saved settings gets those of the tablet paired to it', async () => {
    const server = fakeServer(null);
    const { settingsStore, device, settle } = await freshTablet();
    settingsStore.replace(setUpBooth());

    await expect(device.pairDevice('ABC123', '111111')).resolves.toEqual({ error: '', restored: false, replaced: false });
    expect(settingsStore.get().admin.pin).toBe('4321');
    await settle();
    expect(server.saves()).toHaveLength(1);
    expect(server.device.settings).toEqual(JSON.parse(JSON.stringify(deviceSettingsOf(setUpBooth()))));
    expect(server.device.settings).not.toHaveProperty('packages');
    expect(server.device.settings).not.toHaveProperty('receipt.logo');
  });

  it('sends a change made by staff once, at the next sync', async () => {
    const server = fakeServer(null);
    const { settingsStore, device, settle } = await freshTablet();
    await device.pairDevice('ABC123', '111111');
    await settle();
    expect(server.saves()).toHaveLength(1);

    settingsStore.update((s) => void (s.printer.transport = 'bluetooth'));
    await device.syncNow();
    await device.syncNow();
    expect(server.saves()).toHaveLength(2);
    expect(server.device.settings).toMatchObject({ printer: { transport: 'bluetooth' } });
    expect(device.settingsBackupStore.get()?.json).toContain('"transport":"bluetooth"');
  });

  it('lets go of the franchise it served once no guest is using the booth, settings still waiting included', async () => {
    const server = fakeServer(null, {
      brand: { title: 'Kopi Senja', subtitle: 'Foto sambil ngopi di Kopi Senja', accent: '#e11d48' },
      welcome: { background: 'color', color: '#112233', ribbon: false },
    });
    const { settingsStore, device, settle } = await freshTablet();
    settingsStore.replace(setUpBooth());
    await device.pairDevice('ABC123', '111111');
    await settle();
    expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja');
    expect(settingsStore.get().welcome).toMatchObject({ background: 'color', color: '#112233', ribbon: false });

    // A guest is using the booth, and the dashboard saved again: the settings wait for the booth to be free.
    device.setBoothIdle(false);
    server.device.version = 'v2';
    await device.syncNow();
    // Meanwhile the device is removed in the dashboard (or staff let go of it): nothing changes under the guest.
    device.unpairDevice();
    expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja');
    // Once the booth is free, it shows the plain booth, and the settings that were waiting never arrive.
    device.setBoothIdle(true);
    const after = settingsStore.get();
    expect(after.brand).toEqual(DEFAULT_SETTINGS.brand);
    expect(after.welcome).toEqual(DEFAULT_SETTINGS.welcome);
    expect(after.packages).toEqual(DEFAULT_SETTINGS.packages);
    // What staff set up on this tablet stays.
    expect(after.admin.pin).toBe('4321');
    expect(after.printer.transport).toBe('serial');
    expect(after.receipt.title).toBe('HELLO VIOREN');
    expect(localStorage.getItem('booth.outlet-version.v2')).toBeNull();
  });

  it('changes nothing for an answer that arrives after staff let go of the tablet', async () => {
    const server = fakeServer(null, { brand: { title: 'Kopi Senja', subtitle: 'Foto sambil ngopi di Kopi Senja' } });
    const { settingsStore, device, settle } = await freshTablet();
    await device.pairDevice('ABC123', '111111');
    await settle();
    // The device was renamed and the settings saved again in the dashboard, and the next answer is slow to come.
    server.device.name = 'Booth Kedua';
    server.device.version = 'v2';
    const release = server.holdSync();
    const sync = device.syncNow();
    device.unpairDevice();
    release();
    await expect(sync).resolves.toBe(false);
    // Not paired again by the old answer, and the franchise's settings do not come back.
    expect(device.pairingStore.get()).toBeNull();
    expect(settingsStore.get().brand).toEqual(DEFAULT_SETTINGS.brand);
  });

  it('keeps a new pairing when the answer for the one before it says that one is gone', async () => {
    const server = fakeServer(null);
    const { device } = await freshTablet();
    // The first pairing's own sync is slow to come back, and staff pair the tablet again meanwhile; the old token
    // stops working.
    const release = server.holdSync({ error: 'unpaired' });
    await device.pairDevice('ABC123', '111111');
    await device.pairDevice('ABC123', '111111');
    release();
    // The sync the new pairing asked for, skipped while the old one ran, follows on its own.
    await vi.waitFor(() => expect(server.syncs()).toEqual(['tok-1', 'tok-2']));
    expect(device.pairingStore.get()?.token).toBe('tok-2');
    expect(device.syncState.get().revoked).toBe(false);
  });

  it('fetches the franchise settings again after staff reset the tablet, also while a sync was on its way', async () => {
    const server = fakeServer(null, { brand: { title: 'Kopi Senja', subtitle: 'Foto sambil ngopi di Kopi Senja' } });
    const { settingsStore, device, settle } = await freshTablet();
    await device.pairDevice('ABC123', '111111');
    await settle();
    expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja');
    // Staff open their screen while a sync is on its way, and put the tablet back to its defaults there.
    device.setBoothIdle(false);
    const before = server.syncs().length;
    const release = server.holdSync();
    const sync = device.syncNow();
    settingsStore.replace(structuredClone(DEFAULT_SETTINGS));
    // Leaving their screen asks for the franchise's settings again, then frees the booth.
    device.refetchSettings();
    device.setBoothIdle(true);
    release();
    await sync;
    // The answer on its way knew nothing of that, and does not undo the ask: another sync follows and brings them back.
    await vi.waitFor(() => expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja'));
    // Just the one more, not a sync after sync.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(server.syncs().length - before).toBe(2);
  });

  it('needs no further sync when the answer on its way brings the settings after all', async () => {
    const server = fakeServer(null, { brand: { title: 'Kopi Senja', subtitle: 'Foto sambil ngopi di Kopi Senja' } });
    const { settingsStore, device, settle } = await freshTablet();
    await device.pairDevice('ABC123', '111111');
    await settle();
    // The dashboard saved meanwhile, so the answer on its way brings the settings.
    server.device.version = 'v2';
    const before = server.syncs().length;
    const release = server.holdSync();
    const sync = device.syncNow();
    settingsStore.replace(structuredClone(DEFAULT_SETTINGS));
    device.refetchSettings();
    release();
    await sync;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja');
    expect(server.syncs().length - before).toBe(1);
  });

  it('fetches the settings again when staff reset the tablet while its first sync is still backing it up', async () => {
    const server = fakeServer(null, { brand: { title: 'Kopi Senja', subtitle: 'Foto sambil ngopi di Kopi Senja' } });
    const { settingsStore, device } = await freshTablet();
    // The first sync after pairing gets the franchise's settings, then backs up the tablet's own, slowly.
    const release = server.holdNext('device_save_settings');
    await device.pairDevice('ABC123', '111111');
    await vi.waitFor(() => expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja'));
    // Meanwhile staff open their screen, put the tablet back to its defaults there, and leave.
    device.setBoothIdle(false);
    settingsStore.replace(structuredClone(DEFAULT_SETTINGS));
    device.refetchSettings();
    device.setBoothIdle(true);
    release();
    await vi.waitFor(() => expect(settingsStore.get().brand.subtitle).toBe('Foto sambil ngopi di Kopi Senja'));
  });

  it('shows the plain booth after a restart, when it was let go of before the booth was free again', async () => {
    fakeServer(null);
    vi.stubGlobal('window', { addEventListener: () => undefined });
    const { settingsStore, device } = await freshTablet();
    const left = structuredClone(DEFAULT_SETTINGS);
    left.brand.subtitle = 'Foto sambil ngopi di Kopi Senja';
    left.welcome.background = 'color';
    left.admin.pin = '4321';
    settingsStore.replace(left);
    vi.useFakeTimers({ toFake: ['setInterval'] });
    try {
      device.startCloudSync();
      expect(settingsStore.get().brand).toEqual(DEFAULT_SETTINGS.brand);
      expect(settingsStore.get().welcome).toEqual(DEFAULT_SETTINGS.welcome);
      expect(settingsStore.get().admin.pin).toBe('4321');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('keeps syncing sales while the database does not have the new function yet, and backs up once it does', async () => {
    const server = fakeServer(null);
    server.setSaveMissing(true);
    const { device, settle } = await freshTablet();
    await device.pairDevice('ABC123', '111111');
    await settle();
    expect(device.syncState.get().error).toBe('');
    expect(device.settingsBackupStore.get()).toBeNull();
    expect(server.device.settings).toBeNull();

    server.setSaveMissing(false);
    await expect(device.syncNow()).resolves.toBe(true);
    expect(server.device.settings).toMatchObject({ admin: { pin: DEFAULT_SETTINGS.admin.pin } });
    expect(device.settingsBackupStore.get()).not.toBeNull();
  });
});
