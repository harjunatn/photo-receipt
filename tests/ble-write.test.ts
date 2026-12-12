import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BitImage } from '../src/lib/image/types';
import { classicName, DELIVERY_PRESETS } from '../src/lib/printer/presets';
import { BLE_DEFAULT_RATE, BLE_MIN_RATE, BLE_RETRY_MS, createTransport } from '../src/lib/printer/transports';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

const OPTIONS = { baudRate: 9600, usbShowAll: false };
const AUTO = { bleChunk: 100, bleChunkDelayMs: 0, bleWrite: 'auto' as const };
/** As fast as the tablet can, for the tests that are not about speed. */
const UNPACED = { ...AUTO, bleRate: 0 };

interface Abilities {
  /** Takes confirmed packets. */
  write?: boolean;
  /** Takes unconfirmed packets. */
  writeWithoutResponse?: boolean;
}

/**
 * A Bluetooth LE receipt printer as Chrome shows it. It keeps what arrives, and can be told to
 * refuse large packets, to fail a packet without taking it, or to lose one without saying so.
 */
function fakeBlePrinter(abilities: Abilities = {}) {
  const received: number[] = [];
  const packets: { confirmed: boolean; bytes: number; at: number }[] = [];
  const control = {
    /** Confirmed packets longer than this are refused, as on a link that only carries small ones. */
    refuseAbove: Infinity,
    /** Numbers (counted from 1 over all attempts) of the packets that fail without being taken. */
    failAttempts: new Set<number>(),
    /** Numbers of the unconfirmed packets that are reported as sent but never arrive. */
    loseAttempts: new Set<number>(),
    attempts: 0,
  };
  const take = (confirmed: boolean) => async (chunk: Uint8Array) => {
    control.attempts += 1;
    if (control.failAttempts.has(control.attempts)) throw new DOMException('GATT operation failed for unknown reason.', 'NotSupportedError');
    if (confirmed && chunk.length > control.refuseAbove) throw new DOMException('GATT Error: invalid attribute length.', 'InvalidModificationError');
    packets.push({ confirmed, bytes: chunk.length, at: performance.now() });
    if (!confirmed && control.loseAttempts.has(control.attempts)) return;
    received.push(...chunk);
  };
  const characteristic = {
    properties: { write: abilities.write ?? true, writeWithoutResponse: abilities.writeWithoutResponse ?? true },
    writeValueWithResponse: vi.fn(take(true)),
    writeValueWithoutResponse: vi.fn(take(false)),
  };
  const service = { uuid: '0000ff00-0000-1000-8000-00805f9b34fb', getCharacteristics: async () => [characteristic] };
  const listeners = new Set<() => void>();
  /** Tells the page the link closed, as the browser does. */
  const fireDisconnect = () => listeners.forEach((listener) => listener());
  const gatt = {
    connected: false,
    connect: vi.fn(async () => {
      gatt.connected = true;
      return { getPrimaryServices: async () => [service] };
    }),
    disconnect: vi.fn(() => {
      const was = gatt.connected;
      gatt.connected = false;
      if (was) fireDisconnect();
    }),
  };
  const device = {
    name: 'RPP02N_BLE',
    gatt,
    addEventListener: (_type: string, listener: () => void) => void listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => void listeners.delete(listener),
  };
  Object.defineProperty(globalThis.navigator, 'bluetooth', {
    configurable: true,
    value: { requestDevice: vi.fn(async () => device), getDevices: vi.fn(async () => [device]) },
  });
  return { received, packets, control, characteristic, gatt, fireDisconnect };
}

/** Bytes that are easy to tell apart, none of them zero. */
function pattern(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, i) => (i % 251) + 1);
}

async function connected() {
  const transport = createTransport('bluetooth');
  await transport.connect(OPTIONS);
  return transport;
}

/** Lets work run to its end, however many pauses it takes, and tells how long it took on the clock. */
async function timed(work: Promise<unknown>): Promise<number> {
  const startedAt = performance.now();
  let failure: unknown = null;
  const settled = work.catch((error: unknown) => void (failure = error ?? new Error('failed')));
  await vi.runAllTimersAsync();
  await settled;
  if (failure) throw failure;
  return performance.now() - startedAt;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis.navigator, 'bluetooth');
});

describe('the pace of sending to a Bluetooth LE printer', () => {
  it('goes no faster than the chosen speed, since the printer drops what it cannot take in time', async () => {
    const printer = fakeBlePrinter({ write: false });
    const transport = await connected();
    const data = pattern(8000);
    const took = await timed(transport.write(data, { ...AUTO, bleRate: 4000 }));

    expect(printer.received).toEqual(Array.from(data));
    // 80 packets of 100 bytes, one every 25 ms: two seconds, less the first packet's turn.
    expect(took).toBeCloseTo(1975, 0);
    // At no moment did more than a second's worth (and the packet under way) leave within one second.
    for (const first of printer.packets) {
      const inOneSecond = printer.packets.filter((p) => p.at >= first.at && p.at < first.at + 1000).reduce((sum, p) => sum + p.bytes, 0);
      expect(inOneSecond).toBeLessThanOrEqual(4000 + 100);
    }
  });

  it('keeps that speed across the parts of one receipt, and gives an idle link no credit for a burst', async () => {
    const printer = fakeBlePrinter({ write: false });
    const transport = await connected();
    const took = await timed(
      (async () => {
        for (let part = 0; part < 4; part++) await transport.write(pattern(1000), { ...AUTO, bleRate: 4000 });
      })(),
    );
    expect(took).toBeCloseTo(975, 0);

    // A minute later the next receipt starts at the same pace, not with a minute's worth at once.
    await vi.advanceTimersByTimeAsync(60_000);
    const before = printer.packets.length;
    const again = await timed(transport.write(pattern(2000), { ...AUTO, bleRate: 4000 }));
    expect(printer.packets.length - before).toBe(20);
    expect(again).toBeCloseTo(475, 0);
  });

  it('uses a careful speed when none is given, and none at all when asked', async () => {
    fakeBlePrinter({ write: false });
    const transport = await connected();
    expect(await timed(transport.write(pattern(8000), AUTO))).toBeCloseTo(((8000 - 100) / BLE_DEFAULT_RATE) * 1000, 0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await timed(transport.write(pattern(8000), UNPACED))).toBe(0);
    // The speed the settings start with is that same careful one.
    expect(DEFAULT_SETTINGS.printer.bleRate).toBe(BLE_DEFAULT_RATE);
  });

  it('does not stall when the tablet clock is set back in the middle of a receipt', async () => {
    const printer = fakeBlePrinter({ write: false });
    const transport = await connected();
    const data = pattern(8000);
    const work = transport.write(data, { ...AUTO, bleRate: 4000 });
    await vi.advanceTimersByTimeAsync(500);
    // The time is corrected by an hour, as after a sync with the network.
    vi.setSystemTime(Date.now() - 3_600_000);
    const rest = await timed(work);
    expect(printer.received).toEqual(Array.from(data));
    expect(500 + rest).toBeCloseTo(1975, 0);
  });

  it('takes a speed that is far too low, typed by mistake, for the lowest one that makes sense', async () => {
    fakeBlePrinter({ write: false });
    const transport = await connected();
    // At 4 bytes a second these 1000 bytes would take four minutes.
    expect(await timed(transport.write(pattern(1000), { ...AUTO, bleRate: 4 }))).toBeCloseTo((900 / BLE_MIN_RATE) * 1000, 0);
  });

  it('follows a speed that was raised at once, without first sitting out a turn at the old one', async () => {
    fakeBlePrinter({ write: false });
    const transport = await connected();
    await timed(transport.write(pattern(300), { ...AUTO, bleRate: 500 }));
    // The last packet's turn at the old speed would run for 200 ms more; at the new one it is 25 ms.
    expect(await timed(transport.write(pattern(1000), { ...AUTO, bleRate: 4000 }))).toBeCloseTo(25 + 9 * 25, 0);
  });
});

describe('packets a Bluetooth LE printer does not take', () => {
  it('sends large packets with confirmation when the printer can confirm', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    const data = pattern(1050);
    await timed(transport.write(data, AUTO));
    expect(printer.received).toEqual(Array.from(data));
    expect(printer.packets.every((p) => p.confirmed)).toBe(true);
    expect(printer.packets.map((p) => p.bytes)).toEqual([...Array(10).fill(100), 50]);
    expect(transport.describeLink?.()).toEqual({ service: 'ff00', can: 'wn', mode: 'confirmed', packet: 100, fallbacks: 0, retries: 0 });
  });

  it('falls back to small packets when the printer refuses large ones, losing and doubling nothing', async () => {
    const printer = fakeBlePrinter();
    printer.control.refuseAbove = 20;
    const transport = await connected();
    // As in a real receipt: first the two bytes that reset the printer, then the image.
    await timed(transport.write(Uint8Array.of(0x1b, 0x40), AUTO));
    const data = pattern(1000);
    await timed(transport.write(data, AUTO));
    expect(printer.received).toEqual([0x1b, 0x40, ...data]);
    expect(printer.packets.slice(1).every((p) => !p.confirmed && p.bytes <= 20)).toBe(true);
    expect(transport.describeLink?.()).toMatchObject({ mode: 'unconfirmed', packet: 20, fallbacks: 1 });
    // The reset went out confirmed; the large packet was tried twice before the printer was taken at its word.
    expect(printer.characteristic.writeValueWithResponse).toHaveBeenCalledTimes(3);

    // The next part of the receipt does not try a large packet again.
    await timed(transport.write(pattern(500), AUTO));
    expect(printer.characteristic.writeValueWithResponse).toHaveBeenCalledTimes(3);
  });

  it('does not take one hiccup on the first large packet for a refusal', async () => {
    const printer = fakeBlePrinter();
    printer.control.failAttempts.add(1);
    const transport = await connected();
    const data = pattern(1000);
    await timed(transport.write(data, AUTO));
    expect(printer.received).toEqual(Array.from(data));
    expect(printer.packets.every((p) => p.confirmed && p.bytes === 100)).toBe(true);
    expect(transport.describeLink?.()).toMatchObject({ mode: 'confirmed', packet: 100, fallbacks: 0, retries: 1 });
  });

  it('sends a packet once more after a hiccup, each time one happens, and keeps to large confirmed packets', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    // The seventh packet fails without being taken, as when the tablet's Bluetooth is busy for a moment; later another does.
    printer.control.failAttempts.add(7).add(15);
    const data = pattern(2000);
    const took = await timed(transport.write(data, UNPACED));
    expect(printer.received).toEqual(Array.from(data));
    expect(printer.packets.every((p) => p.confirmed && p.bytes === 100)).toBe(true);
    expect(took).toBe(2 * BLE_RETRY_MS);
    expect(transport.describeLink?.()).toMatchObject({ mode: 'confirmed', packet: 100, fallbacks: 0, retries: 2 });
  });

  it('gives up when the same packet fails twice, and closes the link', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    const dropped = vi.fn();
    transport.onDisconnect = dropped;
    printer.control.failAttempts.add(7).add(8);
    await expect(timed(transport.write(pattern(2000), UNPACED))).rejects.toThrow(/GATT/);
    // Six packets arrived; the seventh was never taken, so nothing arrived twice.
    expect(printer.received).toEqual(Array.from(pattern(600)));
    expect(printer.gatt.disconnect).toHaveBeenCalledTimes(1);
    expect(dropped).toHaveBeenCalledTimes(1);
  });

  it('does not take a small packet that fails twice for a printer that refuses large ones', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    printer.control.failAttempts.add(1).add(2);
    await expect(timed(transport.write(Uint8Array.of(0x1b, 0x40), UNPACED))).rejects.toThrow(/GATT/);
    expect(printer.gatt.disconnect).toHaveBeenCalledTimes(1);

    // On the link opened anew, the image goes in large confirmed packets as before.
    await timed(transport.reconnect(OPTIONS));
    const data = pattern(500);
    await timed(transport.write(data, UNPACED));
    expect(printer.received).toEqual(Array.from(data));
    expect(printer.packets.every((p) => p.confirmed && p.bytes === 100)).toBe(true);
    expect(transport.describeLink?.()).toMatchObject({ fallbacks: 0 });
  });

  it('judges a link opened anew on its own: large packets it refuses twice go small there too', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    await timed(transport.write(pattern(300), UNPACED));
    // The printer drops out and comes back on a link that only carries small packets.
    printer.gatt.disconnect();
    await timed(transport.reconnect(OPTIONS));
    printer.control.refuseAbove = 20;
    const data = pattern(400);
    await timed(transport.write(data, UNPACED));
    expect(printer.received.slice(300)).toEqual(Array.from(data));
    expect(transport.describeLink?.()).toMatchObject({ mode: 'unconfirmed', packet: 20, fallbacks: 1 });
  });

  it('does not wait and try again once the link itself is gone', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    printer.control.failAttempts.add(3);
    const work = transport.write(pattern(1000), UNPACED);
    // The printer goes out of range; the third packet is the first to fail.
    printer.gatt.connected = false;
    await expect(timed(work)).rejects.toThrow(/GATT/);
    // No fourth attempt: sending once more over a link that is gone only delays the report.
    expect(printer.control.attempts).toBe(3);
  });

  it('leaves a link alone that was closed and opened anew while a packet was on its way', async () => {
    const printer = fakeBlePrinter();
    const transport = await connected();
    printer.control.failAttempts.add(3);
    const work = transport.write(pattern(1000), UNPACED);
    // The browser reports the link closed; by the time the third packet fails, a new one may be open.
    printer.fireDisconnect();
    await expect(timed(work)).rejects.toThrow(/GATT/);
    expect(printer.control.attempts).toBe(3);
    // The failed print does not close what may be the fresh link.
    expect(printer.gatt.disconnect).not.toHaveBeenCalled();
  });
});

/**
 * Reads a byte stream the way a receipt printer does: a picture block takes as many bytes as it
 * announced, whatever they are; the zero byte means nothing between commands; anything else that
 * is no command is printed as text. Returns how many bytes came out as text, how many cuts were
 * made and how many image rows were announced.
 */
function readAsPrinter(stream: number[]): { text: number; cuts: number; rows: number } {
  let text = 0;
  let cuts = 0;
  let rows = 0;
  let i = 0;
  while (i < stream.length) {
    const b = stream[i];
    if (b === 0x00) i += 1;
    else if (b === 0x1b && stream[i + 1] === 0x40) i += 2;
    else if (b === 0x1b && stream[i + 1] === 0x64) i += 3;
    else if (b === 0x1d && stream[i + 1] === 0x56) {
      cuts += 1;
      i += stream[i + 2] === 65 || stream[i + 2] === 66 ? 4 : 3;
    } else if (b === 0x1d && stream[i + 1] === 0x76 && stream[i + 2] === 0x30) {
      const bytesPerRow = stream[i + 4] | (stream[i + 5] << 8);
      const height = stream[i + 6] | (stream[i + 7] << 8);
      rows += height;
      i += 8 + bytesPerRow * height;
    } else {
      text += 1;
      i += 1;
    }
  }
  return { text, cuts, rows };
}

describe('a receipt over Bluetooth LE', () => {
  /** An 80 mm receipt, 400 rows tall, with no white in it: every image byte would show as text. */
  const RECEIPT: BitImage = { width: 576, height: 400, bytesPerRow: 72, data: new Uint8Array(72 * 400).fill(0xa5) };
  const BAND = 8 + 96 * 72;
  /** Room for two lost packets of 100 bytes. */
  const GUARD = 200;
  const DEBT_KEY = 'booth.printer.owed.v1';
  /** Packets one copy takes: the reset, four blocks of 96 rows, one of 16, the feed and cut. */
  const PACKETS = 1 + 4 * Math.ceil((BAND + GUARD) / 100) + Math.ceil((8 + 16 * 72 + GUARD) / 100) + 1;

  /** The booth's printer side as it is after the page loads, with what the tablet kept in `stored`. */
  async function freshManager(change: (p: typeof DEFAULT_SETTINGS.printer) => void = () => undefined, stored: Record<string, string> = {}) {
    const memory = new Map<string, string>(Object.entries(stored));
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v), removeItem: (k: string) => memory.delete(k) },
    });
    vi.resetModules();
    const { settingsStore } = await import('../src/lib/settings');
    settingsStore.update((s) => {
      s.printer.transport = 'bluetooth';
      change(s.printer);
    });
    const manager = await import('../src/lib/printer/manager');
    await manager.printer.connect();
    return { ...manager, memory };
  }

  afterEach(() => Reflect.deleteProperty(globalThis, 'localStorage'));

  it('puts zeros after each block of the image, and nothing else between the blocks', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer } = await freshManager();
    await timed(printer.print(RECEIPT));
    expect(fake.packets.length).toBe(PACKETS);
    expect(fake.received.slice(2 + BAND, 2 + BAND + GUARD).every((b) => b === 0)).toBe(true);
    expect(fake.received.slice(2 + BAND + GUARD, 2 + BAND + GUARD + 3)).toEqual([0x1d, 0x76, 0x30]);
    // To a printer that skips the zero byte between commands, the receipt is whole.
    expect(readAsPrinter(fake.received)).toEqual({ text: 0, cuts: 1, rows: 400 });
    expect(printer.state.get().lastPrint).toMatchObject({ ok: true, bytes: fake.received.length });
    expect(printer.state.get().link).toMatchObject({ can: 'n', mode: 'unconfirmed', packet: 100 });
  });

  it('keeps a lost packet from turning the rest of the receipt into text, and still cuts', async () => {
    // The 100th packet sits in the middle of the second block of the image.
    const fake = fakeBlePrinter({ write: false });
    fake.control.loseAttempts.add(100);
    const { printer } = await freshManager();
    await timed(printer.print(RECEIPT));
    expect(readAsPrinter(fake.received)).toEqual({ text: 0, cuts: 1, rows: 400 });

    // Without the zeros, the same loss prints thousands of bytes as text.
    const bare = fakeBlePrinter({ write: false });
    bare.control.loseAttempts.add(100);
    const { printer: unguarded } = await freshManager((p) => void (p.bleGuard = false));
    await timed(unguarded.print(RECEIPT));
    expect(readAsPrinter(bare.received).text).toBeGreaterThan(1000);
  });

  it('heals a packet lost in the last block too, so the receipt is cut and the next one starts clean', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer } = await freshManager();
    // The fifth packet of the last block.
    fake.control.loseAttempts.add(1 + 4 * Math.ceil((BAND + GUARD) / 100) + 5);
    await timed(printer.print(RECEIPT));
    await timed(printer.print(RECEIPT));
    expect(readAsPrinter(fake.received)).toEqual({ text: 0, cuts: 2, rows: 800 });
  });

  it('writes the debt down while a receipt is on its way, so a page that goes away does not garble the next one', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer, owedBytes } = await freshManager();
    const work = printer.print(RECEIPT);
    await vi.advanceTimersByTimeAsync(3000);
    // In the middle of the second block the tablet reloads: the printer is left waiting for the rest.
    expect(printer.state.get().status).toBe('printing');
    expect(owedBytes()).toBe(BAND + GUARD);
    const cutOff = fake.received.slice();
    await timed(work);
    expect(owedBytes()).toBe(0);

    // The page as it comes back after the reload, with the debt the tablet kept.
    const next = fakeBlePrinter({ write: false });
    const reloaded = await freshManager(undefined, { [DEBT_KEY]: String(BAND + GUARD) });
    await timed(reloaded.printer.print(RECEIPT));
    const { text, cuts } = readAsPrinter([...cutOff, ...next.received]);
    expect(text).toBe(0);
    expect(cuts).toBe(1);
    expect(reloaded.owedBytes()).toBe(0);
    // Without the zeros it starts with, that receipt would have come out partly as text.
    const withoutCatchUp = next.received.slice(next.received.findIndex((b) => b !== 0));
    expect(readAsPrinter([...cutOff, ...withoutCatchUp]).text).toBeGreaterThan(1000);
  });

  it('keeps an older, larger debt when the zeros that pay it do not get through', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer, owedBytes } = await freshManager(undefined, { [DEBT_KEY]: '9000' });
    fake.control.failAttempts.add(1).add(2);
    await expect(timed(printer.print(RECEIPT))).rejects.toThrow();
    expect(fake.received).toEqual([]);
    expect(owedBytes()).toBe(9000);
  });

  it('opens the link anew by itself after a packet failed twice, and the next receipt comes out whole', async () => {
    const fake = fakeBlePrinter();
    const { printer, owedBytes } = await freshManager();
    // In the middle of the first block.
    fake.control.failAttempts.add(30).add(31);
    await expect(timed(printer.print(RECEIPT))).rejects.toThrow();
    expect(owedBytes()).toBe(BAND + GUARD);
    // The wait for the automatic reconnect has passed by now.
    expect(printer.state.get()).toMatchObject({ status: 'connected', error: '' });
    expect(fake.gatt.connect).toHaveBeenCalledTimes(2);

    await timed(printer.print(RECEIPT));
    // The block that was cut off (96 rows, part of them blank) and then the whole receipt, with no text between.
    expect(readAsPrinter(fake.received)).toEqual({ text: 0, cuts: 1, rows: 96 + 400 });
    expect(owedBytes()).toBe(0);
  });

  it('owes a whole block when the second of two copies breaks off, and prints clean after', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer, owedBytes } = await freshManager();
    fake.control.failAttempts.add(PACKETS + 50).add(PACKETS + 51);
    await expect(timed(printer.print(RECEIPT, 2))).rejects.toThrow();
    expect(owedBytes()).toBe(BAND + GUARD);
    expect(readAsPrinter(fake.received).cuts).toBe(1);

    await timed(printer.print(RECEIPT));
    expect(readAsPrinter(fake.received)).toMatchObject({ text: 0, cuts: 2 });
  });

  it('leaves a debt alone when printing to the screen: no printer got those zeros', async () => {
    const { printer, owedBytes } = await freshManager((p) => void (p.transport = 'preview'), { [DEBT_KEY]: '5000' });
    await timed(printer.print(RECEIPT));
    expect(printer.state.get().simulated).toMatchObject({ width: 576 });
    expect(owedBytes()).toBe(5000);
  });

  it('cuts a stored debt that cannot be real down to what any block could need', async () => {
    fakeBlePrinter({ write: false });
    const { owedBytes, memory } = await freshManager();
    for (const [stored, owed] of [['Infinity', 0], ['-5', 0], ['abc', 0], ['6920.7', 6920], ['5000000', 128 * 1024]] as const) {
      memory.set(DEBT_KEY, stored);
      expect(owedBytes()).toBe(owed);
    }
  });

  it('records how the link was carrying data when a print breaks off', async () => {
    const fake = fakeBlePrinter();
    const { printer, printProblems } = await freshManager((p) => void (p.bleRate = 0));
    fake.control.failAttempts.add(30).add(31);
    // Staff read what to do; the list of problems also keeps what the browser said.
    await expect(timed(printer.print(RECEIPT))).rejects.toThrow('Printer Bluetooth tidak menerima data yang dikirim. Coba cetak lagi.');
    expect(printProblems.get()[0]).toMatchObject({ kind: 'bluetooth', device: 'RPP02N_BLE', link: 'ff00 wn confirmed 100 retries 1' });
    expect(printProblems.get()[0].message).toMatch(/tidak menerima data.*\[GATT operation failed for unknown reason\.\]$/);
    expect(printer.state.get().lastPrint).toMatchObject({ ok: false });
  });

  it('reports to the dashboard what it can, even when the stored list of problems is damaged', async () => {
    const fake = fakeBlePrinter({ write: false });
    const { printer, printerReport, printProblems } = await freshManager(undefined, { 'booth.printer.problems.v1': '{"not":"a list"}' });
    expect(printerReport()).toEqual({ printer: 'connected', transport: 'bluetooth', device: 'RPP02N_BLE', link: 'ff00 n', print: null, problems: [] });

    // A print that breaks off is still written down, in place of the damaged entry.
    fake.control.failAttempts.add(5).add(6);
    await expect(timed(printer.print(RECEIPT))).rejects.toThrow();
    expect(printProblems.get()).toHaveLength(1);
    expect(printerReport()).toMatchObject({ problems: [{ kind: 'bluetooth' }], print: { ok: false } });
  });
});

describe('printer presets and names', () => {
  it('has the settings start with the middle preset', () => {
    expect(DEFAULT_SETTINGS.printer).toMatchObject(DELIVERY_PRESETS['Sedang (bawaan)']);
  });

  it('keeps Stabil usable on wide paper: large packets, half the speed', () => {
    expect(DELIVERY_PRESETS.Stabil).toMatchObject({ bleChunk: 100, bleWrite: 'auto', bleRate: 2000 });
  });

  it('recognises a printer that has ordinary Bluetooth too by its name', () => {
    expect(classicName('RPP02N_BLE')).toBe('RPP02N');
    expect(classicName('Printer001-ble')).toBe('Printer001');
    expect(classicName('MPT-II')).toBeNull();
    expect(classicName('_BLE')).toBeNull();
    expect(classicName('CABLE')).toBeNull();
  });
});
