import type { BleWriteMode, TransportKind } from '../settings';
import { sleep } from '../util';
import type { Bytes } from './escpos';

export interface ConnectOptions {
  baudRate: number;
  usbShowAll: boolean;
}

export interface WriteOptions {
  bleChunk: number;
  bleChunkDelayMs: number;
  bleWrite: BleWriteMode;
  /** Most bytes a second over Bluetooth LE; 0 sends as fast as the tablet can. Left out: the default below. */
  bleRate?: number;
}

/**
 * How fast data goes to a Bluetooth LE printer unless the operator chose otherwise.
 * Bluetooth LE has no brake: the tablet can hand over data faster than the printer's
 * Bluetooth part passes it on (often a 115200-baud line, about 11 KB a second), and
 * what does not fit is dropped without any error. The printer then reads the rest of
 * the picture as text. A third of that line's speed leaves room for slower printers.
 */
export const BLE_DEFAULT_RATE = 4000;
/** Slower than this a receipt takes minutes; a smaller speed, typed by mistake, counts as this one. */
export const BLE_MIN_RATE = 500;

/** What a link looks like and how data went over it last, for the Printer tab and the dashboard. */
export interface LinkInfo {
  /** The print service in use, e.g. "18f0". */
  service: string;
  /** What its print channel can do: "w" confirmed packets, "n" unconfirmed ones, "wn" both. */
  can: string;
  /** How the last data went, and with how many bytes a packet; empty before the first print. */
  mode: 'confirmed' | 'unconfirmed' | '';
  packet: number;
  /** Times a large packet was refused and small ones took over. */
  fallbacks: number;
  /** Times a packet failed and was sent once more. */
  retries: number;
}

/** A way of getting bytes to the printer. */
export interface Transport {
  readonly kind: TransportKind;
  /** Called when the printer goes away without being asked to (unplugged, switched off, out of range). */
  onDisconnect: (() => void) | null;
  /** Shows the browser's device chooser, so it must run inside a tap handler. Resolves to the device name. */
  connect(options: ConnectOptions): Promise<string>;
  /** Tries to reach a printer the browser already has permission for, without any prompt. */
  reconnect(options: ConnectOptions): Promise<string | null>;
  disconnect(): Promise<void>;
  write(data: Bytes, options: WriteOptions): Promise<void>;
  /** Details of the open link worth showing when a print goes wrong; only Bluetooth LE has any. */
  describeLink?(): LinkInfo | null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function transportSupported(kind: TransportKind): boolean {
  if (kind === 'bluetooth') return 'bluetooth' in navigator;
  if (kind === 'usb') return 'usb' in navigator;
  if (kind === 'serial') return 'serial' in navigator;
  return true;
}

/**
 * Bluetooth Low Energy services that receipt printers use to accept print data.
 * The browser only lets a page talk to services listed up front.
 */
const BLE_PRINT_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '0000fff0-0000-1000-8000-00805f9b34fb',
  // Mini portable printers and generic serial-over-BLE modules.
  '0000ae30-0000-1000-8000-00805f9b34fb',
  '0000ae3a-0000-1000-8000-00805f9b34fb',
  '0000ff12-0000-1000-8000-00805f9b34fb',
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
];

/** A service id as people read it: ff00 for the standard short ids, otherwise its first part. */
function shortUuid(uuid: string): string {
  const standard = /^0000([0-9a-f]{4})-0000-1000-8000-00805f9b34fb$/i.exec(uuid);
  return standard ? standard[1] : uuid.slice(0, 8);
}

/** Bytes that fit in one Bluetooth LE packet on every link, however little the two sides negotiated. */
const BLE_SAFE_PACKET = 20;
/** How long to wait before sending a packet once more after it failed on a link that is still open. */
export const BLE_RETRY_MS = 300;

/**
 * How long opening the Bluetooth link may take. This is where a printer that
 * still believes in an old link hangs, so it is cut off fairly soon.
 */
export const BLE_LINK_MS = 12_000;
/**
 * How long reading the printer's services may take once the link is open.
 * Android can need 10–15 s for this the first time, so it gets much longer.
 */
export const BLE_SERVICES_MS = 25_000;
/** Attempts before giving up; a printer that still thinks it is connected often answers the second or third. */
const BLE_ATTEMPTS = 3;
/** Pause after closing a stale link, so the printer and Android's Bluetooth both notice before the next attempt. */
const BLE_SETTLE_MS = 1000;

const BLE_NOT_ANSWERING =
  'Printer Bluetooth tidak menjawab. Matikan printer, tunggu 5 detik, nyalakan lagi sampai lampunya berkedip, lalu tekan Hubungkan.';

/**
 * The link opened but no service could be read. Android keeps a cache of each
 * device's services; a broken cache reads as empty until it is cleared.
 */
const BLE_NOTHING_READ =
  'Printer tersambung, tetapi jalur cetaknya tidak terbaca. Matikan lalu nyalakan Bluetooth tablet dan printer, lalu Hubungkan lagi. ' +
  'Kalau tetap sama, hapus cache Bluetooth Android: Pengaturan → Aplikasi → tampilkan aplikasi sistem → Bluetooth → Penyimpanan → Hapus cache.';

/** Thrown for a failure that may well pass on the next try. */
class TransientBleError extends Error {}

class BluetoothTransport implements Transport {
  readonly kind = 'bluetooth' as const;
  onDisconnect: (() => void) | null = null;
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  /** Set once this printer has refused a larger packet, so later prints skip the failed attempt. */
  private smallPacketsOnly = false;
  /** Whether this link has carried a large confirmed packet: after that, one that fails is a hiccup, not a refusal. */
  private largeTaken = false;
  /** When the next packet may leave (on the clock that never jumps), and how large the last one was. */
  private paceAt = 0;
  private pacedBytes = 0;
  private link: LinkInfo | null = null;

  /** The attempt in progress, so a manual connect and the automatic retry never open the link at the same time. */
  private opening: Promise<void> | null = null;

  private readonly handleDisconnect = () => {
    // While a link is being opened, its own closing of stale links fires this
    // event too; that is not the printer going away.
    if (this.opening) return;
    this.characteristic = null;
    this.onDisconnect?.();
  };

  async connect(): Promise<string> {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLE_PRINT_SERVICES,
    });
    await this.open(device);
    return device.name || 'Printer Bluetooth';
  }

  /**
   * Opens the link, a few times if need be. Each attempt first closes whatever
   * is left of an earlier link: after a dropped connection the printer can
   * still believe it is connected (its light stays on), and a new attempt then
   * waits forever unless the old link is closed and the attempt timed out.
   */
  private open(device: BluetoothDevice): Promise<void> {
    const run = async () => {
      let lastError: unknown = null;
      // Already connected and working (e.g. an automatic retry queued behind a successful connect): leave it be.
      if (device === this.device && device.gatt?.connected && this.characteristic) return;
      for (let attempt = 0; attempt < BLE_ATTEMPTS; attempt++) {
        // A link the browser still holds without a working print channel is stale: close it first.
        if (device.gatt?.connected || attempt > 0) {
          device.gatt?.disconnect();
          await sleep(BLE_SETTLE_MS);
        }
        try {
          await this.attach(device);
          return;
        } catch (error) {
          lastError = error;
          // An attempt that timed out may still be pending inside the browser; close it before the next one.
          device.gatt?.disconnect();
          this.characteristic = null;
          // Services were read and none can print: trying again will not change that.
          if (!(error instanceof TransientBleError)) throw error;
        }
      }
      throw new Error(lastError instanceof Error ? lastError.message : BLE_NOT_ANSWERING);
    };
    // Wait for any attempt already running, then make this one.
    const next = (this.opening ?? Promise.resolve()).catch(() => undefined).then(run);
    this.opening = next;
    return next.finally(() => {
      if (this.opening === next) this.opening = null;
    });
  }

  async reconnect(): Promise<string | null> {
    // The device picked earlier stays usable until the page reloads; after a
    // reload only printers Chrome chose to remember are reachable.
    let device = this.device;
    if (!device && 'getDevices' in navigator.bluetooth) {
      device = (await navigator.bluetooth.getDevices())[0] ?? null;
    }
    if (!device) return null;
    try {
      await this.open(device);
      return device.name || 'Printer Bluetooth';
    } catch {
      return null;
    }
  }

  private async attach(device: BluetoothDevice): Promise<void> {
    if (!device.gatt) throw new Error('Perangkat ini tidak mendukung Bluetooth Low Energy.');
    device.removeEventListener('gattserverdisconnected', this.handleDisconnect);
    device.addEventListener('gattserverdisconnected', this.handleDisconnect);
    this.device = device;

    // Whatever stops the link from opening (a stale link, a busy radio) may pass on the next try.
    const server = await withTimeout(device.gatt.connect(), BLE_LINK_MS, BLE_NOT_ANSWERING).catch(() => {
      throw new TransientBleError(BLE_NOT_ANSWERING);
    });
    // Reading the services fails or comes back empty now and then (a link that drops half-way, a stale
    // Android cache); both are worth another try. Only taking too long counts as not answering.
    const services = await withTimeout(server.getPrimaryServices(), BLE_SERVICES_MS, BLE_NOT_ANSWERING).catch((error: unknown) => {
      throw new TransientBleError(error instanceof Error && error.message === BLE_NOT_ANSWERING ? BLE_NOT_ANSWERING : BLE_NOTHING_READ);
    });
    if (services.length === 0) throw new TransientBleError(BLE_NOTHING_READ);
    for (const service of services) {
      const characteristics = await service.getCharacteristics().catch(() => []);
      const writable =
        characteristics.find((c) => c.properties.writeWithoutResponse) ?? characteristics.find((c) => c.properties.write);
      if (writable) {
        this.characteristic = writable;
        this.largeTaken = false;
        const can = (writable.properties.write ? 'w' : '') + (writable.properties.writeWithoutResponse ? 'n' : '');
        // Counts carry over a reconnect: they tell how this printer has behaved since the page opened.
        this.link = {
          service: shortUuid(service.uuid),
          can,
          mode: '',
          packet: 0,
          fallbacks: this.link?.fallbacks ?? 0,
          retries: this.link?.retries ?? 0,
        };
        return;
      }
    }
    device.gatt.disconnect();
    // Name what was found, so the printer can be added to the list above if it prints in its own way.
    throw new Error(
      `Perangkat ini tidak dikenali sebagai printer struk Bluetooth (BLE). Layanan yang terbaca: ${services.map((s) => shortUuid(s.uuid)).join(', ')}.`,
    );
  }

  async disconnect(): Promise<void> {
    this.device?.removeEventListener('gattserverdisconnected', this.handleDisconnect);
    this.device?.gatt?.disconnect();
    this.characteristic = null;
    this.device = null;
    this.link = null;
  }

  describeLink(): LinkInfo | null {
    return this.link ? { ...this.link } : null;
  }

  /** Waits until the next packet may leave, so that no more than `rate` bytes a second go out. */
  private async pace(bytes: number, rate: number): Promise<void> {
    if (rate <= 0) return;
    // The clock that only runs forward: setting the tablet's time must not hold a print up.
    const now = performance.now();
    // A packet's turn starts where the one before it ends. It never waits longer than that packet's
    // share of time at the speed asked for now, so a speed that was raised counts at once; and an
    // idle link earns no credit for a burst.
    const wait = Math.max(0, Math.min(this.paceAt - now, (this.pacedBytes * 1000) / rate));
    this.pacedBytes = bytes;
    this.paceAt = now + wait + (bytes * 1000) / rate;
    if (wait > 0) await sleep(wait);
  }

  async write(data: Bytes, options: WriteOptions): Promise<void> {
    const characteristic = this.characteristic;
    if (!characteristic) throw new Error('Printer Bluetooth belum terhubung.');
    const { write: canConfirm, writeWithoutResponse: canSkipConfirm } = characteristic.properties;
    const asked = options.bleRate === undefined || !Number.isFinite(options.bleRate) ? BLE_DEFAULT_RATE : options.bleRate;
    const rate = asked <= 0 ? 0 : Math.max(BLE_MIN_RATE, asked);
    let size = this.smallPacketsOnly ? BLE_SAFE_PACKET : Math.min(512, Math.max(BLE_SAFE_PACKET, Math.round(options.bleChunk)));

    let offset = 0;
    let retried = false;
    while (offset < data.length) {
      // An unconfirmed packet longer than the link allows is cut short without
      // any error, which garbles the print. So in automatic mode anything above
      // the always-safe size is sent with confirmation, where the printer
      // either takes the whole packet or refuses it.
      const withoutResponse =
        options.bleWrite === 'without-response' ||
        (options.bleWrite === 'auto' && canSkipConfirm && (size <= BLE_SAFE_PACKET || !canConfirm));
      const chunk = data.subarray(offset, offset + size);
      // Nothing along a Bluetooth LE link holds the tablet back when the printer falls
      // behind: what does not fit is dropped without a word. So the pace is kept here.
      await this.pace(chunk.length, rate);
      try {
        if (withoutResponse) await characteristic.writeValueWithoutResponse(chunk);
        else await characteristic.writeValueWithResponse(chunk);
      } catch (error) {
        // The link itself is gone: nothing more can be sent over it.
        if (this.characteristic !== characteristic || this.device?.gatt?.connected === false) throw error;
        if (!retried) {
          // Most failures on an open link are a hiccup (the tablet's Bluetooth busy for a moment),
          // and a packet that failed has as a rule not reached the printer: one more try after a pause.
          retried = true;
          if (this.link) this.link.retries += 1;
          await sleep(BLE_RETRY_MS);
          continue;
        }
        retried = false;
        if (!withoutResponse && chunk.length > BLE_SAFE_PACKET && !this.largeTaken) {
          // A large packet, twice, on a link that has never carried one: the printer refuses them.
          // From here on everything goes in the always-safe size, this packet first.
          size = BLE_SAFE_PACKET;
          this.smallPacketsOnly = true;
          if (this.link) this.link.fallbacks += 1;
          continue;
        }
        // Twice, and not because the packet was too large: the link is of no use as it is.
        // Smaller packets would not help; closing it makes the booth open a fresh one.
        if (this.device?.gatt?.connected) this.device.gatt.disconnect();
        throw error;
      }
      retried = false;
      if (!withoutResponse && chunk.length > BLE_SAFE_PACKET) this.largeTaken = true;
      if (this.link) {
        this.link.mode = withoutResponse ? 'unconfirmed' : 'confirmed';
        this.link.packet = size;
      }
      offset += chunk.length;
      if (options.bleChunkDelayMs > 0) await sleep(options.bleChunkDelayMs);
    }
  }
}

const USB_PRINTER_CLASS = 7;
const USB_CHUNK = 4096;
/** How often, and after how long, a refused USB write is tried again. */
const USB_STALL_RETRIES = 3;
const USB_STALL_WAIT_MS = 300;

class UsbTransport implements Transport {
  readonly kind = 'usb' as const;
  onDisconnect: (() => void) | null = null;
  private device: USBDevice | null = null;
  private interfaceNumber = 0;
  private endpoint = 0;

  private readonly handleUnplug = (event: USBConnectionEvent) => {
    if (event.device !== this.device) return;
    this.device = null;
    this.onDisconnect?.();
  };

  async connect(options: ConnectOptions): Promise<string> {
    const device = await navigator.usb.requestDevice({
      filters: options.usbShowAll ? [] : [{ classCode: USB_PRINTER_CLASS }],
    });
    await this.open(device);
    return this.describe(device);
  }

  async reconnect(): Promise<string | null> {
    for (const device of await navigator.usb.getDevices()) {
      try {
        await this.open(device);
        return this.describe(device);
      } catch {
        // Not a printer, or already claimed elsewhere: try the next remembered device.
      }
    }
    return null;
  }

  private describe(device: USBDevice): string {
    return device.productName || device.manufacturerName || 'Printer USB';
  }

  private async open(device: USBDevice): Promise<void> {
    await device.open();
    try {
      if (!device.configuration) await device.selectConfiguration(1);
      const candidates = this.outputs(device);
      if (candidates.length === 0) throw new Error('Perangkat USB ini tidak punya jalur untuk mencetak. Pastikan yang dipilih printernya, bukan hub.');

      // Some printers expose more than one interface and the tablet may refuse
      // the first; try each one that can take print data until one is granted.
      for (const target of candidates) {
        try {
          await device.claimInterface(target.interfaceNumber);
        } catch {
          continue;
        }
        this.interfaceNumber = target.interfaceNumber;
        this.endpoint = target.endpoint;
        this.device = device;
        navigator.usb.addEventListener('disconnect', this.handleUnplug);
        return;
      }
      const classes = candidates.map((c) => c.interfaceClass).join(', ');
      throw new Error(
        `Printer "${this.describe(device)}" terdeteksi, tapi tablet menolak memberikannya ke Chrome (kelas antarmuka: ${classes}). ` +
          'Biasanya karena aplikasi lain sedang memakai printer ini. Tutup aplikasi printer lain, cabut lalu colok lagi kabel USB-nya, ' +
          'dan saat Android bertanya aplikasi mana yang membuka perangkat USB ini, pilih Chrome. Lalu tekan Hubungkan lagi.',
      );
    } catch (error) {
      await device.close().catch(() => undefined);
      throw error;
    }
  }

  /** Interfaces that can take print data: the ones that say they are a printer first, then any other bulk output. */
  private outputs(device: USBDevice): { interfaceNumber: number; endpoint: number; interfaceClass: number }[] {
    const found = [];
    for (const iface of device.configuration?.interfaces ?? []) {
      const alternate = iface.alternate;
      const out = alternate.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (out) found.push({ interfaceNumber: iface.interfaceNumber, endpoint: out.endpointNumber, interfaceClass: alternate.interfaceClass });
    }
    return found.sort((x, y) => Number(y.interfaceClass === USB_PRINTER_CLASS) - Number(x.interfaceClass === USB_PRINTER_CLASS));
  }

  async disconnect(): Promise<void> {
    const device = this.device;
    this.device = null;
    navigator.usb.removeEventListener('disconnect', this.handleUnplug);
    if (!device) return;
    await device.releaseInterface(this.interfaceNumber).catch(() => undefined);
    await device.close().catch(() => undefined);
  }

  async write(data: Bytes): Promise<void> {
    const device = this.device;
    if (!device) throw new Error('Printer USB belum terhubung.');
    let stalls = 0;
    for (let offset = 0; offset < data.length; ) {
      const chunk = data.subarray(offset, offset + USB_CHUNK);
      const result = await device.transferOut(this.endpoint, chunk);
      if (result.status === 'ok') {
        offset += chunk.length;
        continue;
      }
      // A printer that is busy (hot print head, a moment without paper) may refuse data for a
      // moment. Clear the refusal and carry on from where it stopped, a few times before giving up.
      offset += result.bytesWritten;
      if (result.status !== 'stall' || stalls >= USB_STALL_RETRIES) throw new Error('Printer USB menolak data.');
      stalls += 1;
      await device.clearHalt('out', this.endpoint);
      await sleep(USB_STALL_WAIT_MS * stalls);
    }
  }
}

const SERIAL_CHUNK = 512;

/**
 * The classic Bluetooth Serial Port Profile. Chrome on Android (138 and later)
 * offers printers paired in Android's Bluetooth settings as serial ports with
 * this service; dual-mode receipt printers such as the P7A print reliably this way.
 */
const BLUETOOTH_SPP = '00001101-0000-1000-8000-00805f9b34fb';

/** Fields of the Web Serial API that the bundled DOM types do not describe yet. */
type BluetoothSerialRequest = { allowedBluetoothServiceClassIds?: string[] };
type BluetoothSerialInfo = { bluetoothServiceClassId?: string | number };

class SerialTransport implements Transport {
  readonly kind = 'serial' as const;
  onDisconnect: (() => void) | null = null;
  private port: SerialPort | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;

  /** The port went away. Android never fires the 'disconnect' event for Bluetooth ports, so a failed write lands here too. */
  private readonly handleDisconnect = () => {
    const { port, writer } = this;
    this.port = null;
    this.writer = null;
    port?.removeEventListener('disconnect', this.handleDisconnect);
    try {
      writer?.releaseLock();
    } catch {
      // The stream is already broken.
    }
    // Closed so that the next attempt can open the same port again.
    void port?.close().catch(() => undefined);
    this.onDisconnect?.();
  };

  async connect(options: ConnectOptions): Promise<string> {
    const request: SerialPortRequestOptions & BluetoothSerialRequest = { allowedBluetoothServiceClassIds: [BLUETOOTH_SPP] };
    const port = await navigator.serial.requestPort(request);
    // Picking the printer again while it is open: start from a clean port.
    if (this.port) await this.disconnect();
    await this.open(port, options.baudRate);
    return portName(port);
  }

  async reconnect(options: ConnectOptions): Promise<string | null> {
    // Chrome remembers ports the page was given, also after a reload, so a paired
    // Bluetooth printer comes back without anyone picking it again.
    for (const port of await navigator.serial.getPorts()) {
      try {
        await this.open(port, options.baudRate);
        return portName(port);
      } catch {
        // Port busy, printer off or out of range: try the next one.
      }
    }
    return null;
  }

  private async open(port: SerialPort, baudRate: number): Promise<void> {
    try {
      await port.open({ baudRate });
    } catch (error) {
      // A port left open by an earlier attempt that failed half-way: close it and try once more.
      if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
      await port.close().catch(() => undefined);
      await port.open({ baudRate });
    }
    if (!port.writable) {
      await port.close();
      throw new Error('Port serial ini tidak bisa ditulisi.');
    }
    port.addEventListener('disconnect', this.handleDisconnect);
    this.port = port;
    this.writer = port.writable.getWriter();
  }

  async disconnect(): Promise<void> {
    const { port, writer } = this;
    this.port = null;
    this.writer = null;
    port?.removeEventListener('disconnect', this.handleDisconnect);
    writer?.releaseLock();
    await port?.close().catch(() => undefined);
  }

  async write(data: Bytes): Promise<void> {
    const writer = this.writer;
    if (!writer) throw new Error('Printer serial belum terhubung.');
    try {
      for (let offset = 0; offset < data.length; offset += SERIAL_CHUNK) {
        await writer.write(data.subarray(offset, offset + SERIAL_CHUNK));
      }
    } catch (error) {
      // The printer was switched off or went out of range: report it, so the booth reconnects when it is back.
      if (this.writer === writer) this.handleDisconnect();
      throw error;
    }
  }
}

/** "Printer Bluetooth (P7A…)" is not available from the port, so say which kind of link it is. */
function portName(port: SerialPort): string {
  const info = port.getInfo() as SerialPortInfo & BluetoothSerialInfo;
  return info.bluetoothServiceClassId !== undefined ? 'Printer Bluetooth (serial)' : 'Printer serial';
}

/** Collects the job instead of printing it, so it can be shown on screen. */
export class PreviewTransport implements Transport {
  readonly kind = 'preview' as const;
  onDisconnect: (() => void) | null = null;
  private received: Bytes[] = [];

  async connect(): Promise<string> {
    return 'Simulasi (tampil di layar)';
  }

  async reconnect(): Promise<string | null> {
    return 'Simulasi (tampil di layar)';
  }

  async disconnect(): Promise<void> {
    this.received = [];
  }

  async write(data: Bytes): Promise<void> {
    this.received.push(data.slice());
    // Take a moment per band so the progress display behaves like a real print.
    await sleep(Math.min(80, data.length / 200));
  }

  /** Hands over everything received since the last call. */
  takeJob(): Bytes[] {
    const job = this.received;
    this.received = [];
    return job;
  }
}

export function createTransport(kind: TransportKind): Transport {
  if (!transportSupported(kind)) {
    throw new Error('Browser ini tidak mendukung koneksi tersebut. Gunakan Google Chrome di Android atau komputer.');
  }
  if (kind === 'bluetooth') return new BluetoothTransport();
  if (kind === 'usb') return new UsbTransport();
  if (kind === 'serial') return new SerialTransport();
  return new PreviewTransport();
}
