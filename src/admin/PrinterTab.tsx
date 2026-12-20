import { useEffect, useMemo, useState } from 'preact/hooks';
import { listSessions } from '../lib/db';
import { samplePhoto } from '../lib/demoScene';
import { printer, printProblems, usePrinter } from '../lib/printer/manager';
import { classicName, DELIVERY_PRESET_NAMES, DELIVERY_PRESETS, matchingPreset } from '../lib/printer/presets';
import { useStore } from '../lib/store';
import { BLE_MIN_RATE, transportSupported } from '../lib/printer/transports';
import { composePhotoOnly, composeTestPage, loadReceiptFonts, receiptToBits } from '../lib/receipt/compose';
import { DEFAULT_SETTINGS, useSettings, type TransportKind } from '../lib/settings';
import { ReceiptPaper } from '../ui/components';
import { ChevronDownIcon, ResetIcon, SlidersIcon } from '../ui/icons';
import { edit, printWithFeedback } from './actions';
import { Check, NumberField, Segmented, Slider } from './fields';
import { CardFlow } from '../ui/CardFlow';

const KIND_HINTS: Record<TransportKind, string> = {
  usb: 'Sambungkan printer ke tablet dengan kabel (lewat OTG / USB hub). Tekan Hubungkan, pilih printernya di jendela Chrome, lalu izinkan.',
  bluetooth:
    'Untuk printer dengan Bluetooth Low Energy (BLE). Nyalakan printer, tekan Hubungkan, lalu pilih printernya di jendela Chrome — tidak perlu pairing lewat pengaturan Android. Printer yang juga punya Bluetooth biasa lebih cepat dan lebih stabil lewat jenis koneksi Serial: tandanya halaman tes-nya mencantumkan PIN (misalnya P7A), atau namanya di daftar berakhiran _BLE. Setelah aplikasi diperbarui, printer BLE harus dihubungkan ulang.',
  serial:
    'Untuk printer Bluetooth biasa (yang punya PIN, misalnya P7A) dan printer dengan adaptor serial. Sekali saja: pairing printernya di Pengaturan → Bluetooth tablet (PIN biasanya 0000 atau 1234), lalu tekan Hubungkan dan pilih printernya. Setelah itu aplikasi menyambung sendiri, juga setelah dimuat ulang atau diperbarui. Butuh Chrome versi 138 ke atas.',
  preview: 'Tidak mencetak ke kertas. Hasil cetak ditampilkan di layar — cocok untuk mencoba aplikasi tanpa printer.',
};

const KIND_LABEL: Record<TransportKind, string> = { usb: 'USB', bluetooth: 'Bluetooth', serial: 'Serial', preview: 'Simulasi' };

const LINK_MODE_LABEL = { confirmed: 'dengan konfirmasi', unconfirmed: 'tanpa konfirmasi' };
/** What a Bluetooth printer's print channel accepts, by the letters the link reports. */
const LINK_CAN_LABEL: Record<string, string> = {
  wn: 'menerima kiriman dengan dan tanpa konfirmasi',
  w: 'hanya menerima kiriman dengan konfirmasi',
  n: 'hanya menerima kiriman tanpa konfirmasi',
};

const STATUS_LABEL = {
  disconnected: 'Belum terhubung',
  connecting: 'Menghubungkan…',
  connected: 'Terhubung',
  printing: 'Sedang mencetak…',
};

const DITHER_LABEL = {
  atkinson: 'Atkinson',
  'floyd-steinberg': 'Floyd–Steinberg',
  ordered: 'Pola kotak',
  threshold: 'Hitam-putih',
} as const;

const RASTER_MODE_LABEL = { gsv0: 'GS v 0', escstar: 'ESC *' };
const BLE_WRITE_LABEL = { auto: 'otomatis', 'with-response': 'dengan konfirmasi', 'without-response': 'tanpa konfirmasi' };

export function PrinterTab() {
  const { printer: p } = useSettings();
  const state = usePrinter();
  const [sample, setSample] = useState<CanvasImageSource>(() => samplePhoto(4 / 3, 2));
  // Picking a kind only chooses what Hubungkan connects to; the printer in use stays connected until then.
  const [kind, setKind] = useState<TransportKind>(p.transport);
  useEffect(() => setKind(p.transport), [p.transport]);
  const supported = transportSupported(kind);
  const linked = state.status === 'connected' || state.status === 'printing';
  const otherLink = linked && state.kind !== kind;
  const classic = linked && state.kind === 'bluetooth' ? classicName(state.deviceName) : null;

  // Tune against a real guest photo when there is one; skin tones are what matters.
  useEffect(() => {
    let cancelled = false;
    listSessions()
      .then((sessions) => (sessions[0]?.photos[0] ? createImageBitmap(sessions[0].photos[0]) : null))
      .then((bitmap) => {
        if (bitmap && !cancelled) setSample(bitmap);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const preview = useMemo(
    () => receiptToBits(composePhotoOnly(p.dots, sample, 4 / 3), p.raster),
    [p.dots, p.raster, sample],
  );

  const testPrint = async () => {
    await loadReceiptFonts();
    await printWithFeedback(receiptToBits(composeTestPage(p.dots, sample), p.raster));
  };

  // The settings few people need stay closed until asked for.
  const [advanced, setAdvanced] = useState(false);
  const preset = matchingPreset(p);

  return (
    <CardFlow>
      <section class="panel">
        <div class="card-head">
          <div>
            <h2>Koneksi printer</h2>
            {state.deviceName && <p class="hint mono">{state.deviceName}</p>}
          </div>
          <span class={`tag ${linked ? 'ok' : state.status === 'connecting' ? 'warn' : 'err'}`}>{STATUS_LABEL[state.status]}</span>
        </div>
        <Segmented
          label="Jenis koneksi"
          value={kind}
          options={(['usb', 'bluetooth', 'serial', 'preview'] as const).map((value) => ({ value, label: KIND_LABEL[value] }))}
          hint={KIND_HINTS[kind]}
          onChange={setKind}
        />
        {!supported && (
          <p class="banner err">
            Browser ini tidak mendukung koneksi tersebut. Pakai Google Chrome di tablet Android atau di komputer.
          </p>
        )}
        {otherLink && (
          <p class="hint">
            Printer masih tersambung lewat {KIND_LABEL[state.kind]}. Tekan Hubungkan untuk beralih ke {KIND_LABEL[kind]}; sambungan
            lama tetap dipakai sampai yang baru berhasil.
          </p>
        )}
        {state.error && <p class="error-text">{state.error}</p>}
        {classic && (
          <p class="banner">
            Nama printer ini berakhiran _BLE: biasanya ia juga punya Bluetooth biasa, dengan nama {classic}. Lewat jenis koneksi
            Serial cetaknya lebih cepat dan lebih stabil. Caranya: pairing {classic} di Pengaturan → Bluetooth tablet (PIN biasanya
            0000 atau 1234), lalu pilih Serial di atas dan tekan Hubungkan.
          </p>
        )}
        {linked && <LinkFacts />}
        <div class="btn-row even">
          {(state.status === 'disconnected' || otherLink) && (
            <button class="btn primary" disabled={!supported} onClick={() => void printer.connect(kind)}>
              Hubungkan
            </button>
          )}
          {state.status !== 'disconnected' && (
            <button class="btn" disabled={state.status === 'printing'} onClick={() => void printer.disconnect()}>
              Putuskan
            </button>
          )}
          <button class="btn" disabled={state.status !== 'connected'} onClick={() => void testPrint()}>
            Tes cetak
          </button>
        </div>
        {kind === 'usb' && (
          <div class="box">
            <Check
              label="Tampilkan semua perangkat USB"
              hint="Nyalakan jika printer tidak muncul di daftar saat menekan Hubungkan."
              checked={p.usbShowAll}
              onChange={(v) => edit((s) => void (s.printer.usbShowAll = v))}
            />
          </div>
        )}
      </section>

      <section class="panel">
        <h2>Kertas & pemotong</h2>
        <Segmented
          label="Lebar kertas"
          value={p.paperWidth}
          options={[
            { value: 80, label: '80 mm' },
            { value: 58, label: '58 mm' },
          ]}
          onChange={(width) => {
            // Tapping the width already chosen must not undo a hand-tuned print width.
            if (width === p.paperWidth) return;
            edit((s) => {
              s.printer.paperWidth = width;
              s.printer.dots = width === 80 ? 576 : 384;
            });
          }}
        />
        <NumberField
          label="Lebar cetak (titik per baris)"
          hint="Biasanya 576 untuk 80 mm dan 384 untuk 58 mm. Kecilkan jika tepi kanan terpotong. Selalu kelipatan 8."
          value={p.dots}
          min={200}
          max={832}
          step={8}
          onChange={(v) => {
            const dots = Math.round(v / 8) * 8;
            edit((s) => void (s.printer.dots = dots), dots === v ? undefined : `Lebar cetak disimpan ${dots} titik (harus kelipatan 8).`);
          }}
        />
        <Segmented
          label="Potong kertas setelah cetak"
          value={p.cut}
          options={[
            { value: 'partial', label: 'Sebagian' },
            { value: 'full', label: 'Penuh' },
            { value: 'none', label: 'Tidak' },
          ]}
          hint="Pilih Tidak untuk printer tanpa pemotong otomatis (kertas disobek manual)."
          onChange={(cut) => edit((s) => void (s.printer.cut = cut))}
        />
        <NumberField
          label="Baris kosong di akhir"
          value={p.feedLines}
          min={0}
          max={12}
          onChange={(v) => edit((s) => void (s.printer.feedLines = v))}
        />
      </section>

      <section class="panel span">
        <div>
          <h2>Kualitas cetak foto</h2>
          <p class="hint" style={{ maxWidth: '820px', marginTop: '6px' }}>
            Pratinjau di kanan menunjukkan titik-titik yang benar-benar dikirim ke printer. Kertas thermal mencetak lebih gelap
            daripada layar — kalau hasil asli terlalu gelap, naikkan Kecerahan/Gamma atau turunkan Kepadatan. Ubah satu
            pengaturan, lalu Tes cetak.
          </p>
        </div>
        <div class="quality">
          <div class="quality-controls">
            <Slider label="Kecerahan" value={p.raster.brightness} min={-50} max={50} onChange={(v) => edit((s) => void (s.printer.raster.brightness = v))} />
            <Slider label="Kontras" value={p.raster.contrast} min={-50} max={50} onChange={(v) => edit((s) => void (s.printer.raster.contrast = v))} />
            <Slider
              label="Gamma (terang-gelap wajah)"
              value={p.raster.gamma}
              min={0.6}
              max={2.2}
              step={0.05}
              format={(v) => v.toFixed(2)}
              onChange={(v) => edit((s) => void (s.printer.raster.gamma = v))}
            />
            <Slider
              label="Kepadatan hitam"
              value={p.raster.density}
              min={50}
              max={100}
              format={(v) => `${v}%`}
              hint="Turunkan jika area gelap jadi blok hitam pekat."
              onChange={(v) => edit((s) => void (s.printer.raster.density = v))}
            />
            <Slider
              label="Detail (kontras lokal + ketajaman)"
              value={p.raster.detail}
              min={0}
              max={100}
              onChange={(v) => edit((s) => void (s.printer.raster.detail = v))}
            />
            <Check
              label="Level otomatis"
              hint="Menyesuaikan foto yang terlalu gelap atau pucat sebelum dicetak."
              checked={p.raster.autoLevels}
              onChange={(v) => edit((s) => void (s.printer.raster.autoLevels = v))}
            />
            <Segmented
              label="Pola titik (dither)"
              value={p.raster.dither}
              options={(Object.keys(DITHER_LABEL) as (keyof typeof DITHER_LABEL)[]).map((value) => ({ value, label: DITHER_LABEL[value] }))}
              hint="Atkinson lebih terang dan bersih; Floyd–Steinberg lebih halus tapi cenderung gelap."
              onChange={(dither) => edit((s) => void (s.printer.raster.dither = dither))}
            />
            <button class="btn block" onClick={() => edit((s) => void (s.printer.raster = structuredClone(DEFAULT_SETTINGS.printer.raster)))}>
              <ResetIcon size={16} />
              Kembalikan ke bawaan
            </button>
          </div>
          <div class="preview-stage">
            <div class="paper-sheet">
              <ReceiptPaper bits={preview} />
              {/* What the preview was made with, to read back when comparing it with a real print. */}
              <div class="paper-meta">
                <span>
                  {p.paperWidth} mm · {p.dots} titik
                </span>
                <span>{DITHER_LABEL[p.raster.dither]}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="panel span">
        <div class="card-head advanced-head">
          <div class="card-title">
            <span class="icon-box">
              <SlidersIcon />
            </span>
            <div>
              <h2>Lanjutan: kestabilan pengiriman data</h2>
              <p class="hint">
                {preset ?? 'Setelan sendiri'} · {RASTER_MODE_LABEL[p.rasterMode]} · Bluetooth {BLE_WRITE_LABEL[p.bleWrite]}. Ubah hanya
                kalau cetakan putus atau berantakan.
              </p>
            </div>
          </div>
          <button class="btn" aria-expanded={advanced} aria-controls="printer-advanced" onClick={() => setAdvanced(!advanced)}>
            {advanced ? 'Tutup' : 'Lihat'}
            <ChevronDownIcon />
          </button>
        </div>
        {advanced && (
          <div class="advanced-body" id="printer-advanced">
            <div class="wide">
              <Segmented
                label="Mode kirim"
                value={preset}
                options={DELIVERY_PRESET_NAMES.map((value) => ({ value, label: value }))}
                hint="Biarkan bawaan kecuali ada masalah. Cetakan berantakan atau berhenti di tengah (terutama Bluetooth) biasanya hilang dengan mode Stabil. Mengubah angka di bawah dengan tangan melepas pilihan ini."
                onChange={(name) => edit((s) => Object.assign(s.printer, DELIVERY_PRESETS[name]))}
              />
            </div>
            <Segmented
              label="Format gambar"
              value={p.rasterMode}
              options={[
                { value: 'gsv0', label: 'GS v 0 (umum)' },
                { value: 'escstar', label: 'ESC * (printer lama)' },
              ]}
              onChange={(mode) => edit((s) => void (s.printer.rasterMode = mode))}
            />
            <NumberField label="Baris gambar per kiriman" value={p.bandRows} min={24} max={1024} step={8} onChange={(v) => edit((s) => void (s.printer.bandRows = v))} />
            <NumberField label="Jeda antar kiriman (ms)" value={p.bandDelayMs} min={0} max={500} onChange={(v) => edit((s) => void (s.printer.bandDelayMs = v))} />
            <NumberField label="Bluetooth: byte per paket" value={p.bleChunk} min={20} max={512} onChange={(v) => edit((s) => void (s.printer.bleChunk = v))} />
            <NumberField label="Bluetooth: jeda per paket (ms)" value={p.bleChunkDelayMs} min={0} max={100} onChange={(v) => edit((s) => void (s.printer.bleChunkDelayMs = v))} />
            <NumberField
              label="Bluetooth: kecepatan kirim (byte per detik)"
              hint="Printer Bluetooth membuang data yang datang lebih cepat daripada yang sanggup ia terima, lalu sisa struk keluar sebagai huruf acak. Turunkan kalau itu masih terjadi."
              value={p.bleRate}
              min={BLE_MIN_RATE}
              max={50000}
              step={500}
              onChange={(v) => edit((s) => void (s.printer.bleRate = v))}
            />
            <Segmented
              label="Bluetooth: cara kirim"
              value={p.bleWrite}
              options={[
                { value: 'auto', label: 'Otomatis' },
                { value: 'with-response', label: 'Dengan konfirmasi' },
                { value: 'without-response', label: 'Tanpa konfirmasi' },
              ]}
              onChange={(mode) => edit((s) => void (s.printer.bleWrite = mode))}
            />
            <Check
              label="Bluetooth: pengaman data hilang"
              hint="Menyisipkan sedikit data kosong setelah tiap potongan gambar, supaya data yang hilang di jalan hanya merusak satu potongan dan sisa struk tetap benar. Matikan hanya kalau muncul celah putih di antara potongan gambar."
              checked={p.bleGuard}
              onChange={(v) => edit((s) => void (s.printer.bleGuard = v))}
            />
            <Segmented
              label="Serial: kecepatan (baud)"
              hint="Hanya untuk printer dengan kabel/adaptor serial; printer Bluetooth tidak terpengaruh."
              value={p.baudRate}
              options={[9600, 19200, 38400, 57600, 115200].map((value) => ({ value, label: String(value) }))}
              onChange={(baud) => edit((s) => void (s.printer.baudRate = baud))}
            />
          </div>
        )}
      </section>

      <PrintProblems />
    </CardFlow>
  );
}

const KB = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

/**
 * How the link carries data and how the last receipt went. Bluetooth printers differ in this,
 * and it is what to read out when a print came out wrong.
 */
function LinkFacts() {
  const { link, lastPrint } = usePrinter();
  if (!link && !lastPrint) return null;
  const seconds = lastPrint ? lastPrint.ms / 1000 : 0;
  return (
    <p class="hint">
      {link && (
        <>
          Jalur {link.service}
          {LINK_CAN_LABEL[link.can] ? ` · ${LINK_CAN_LABEL[link.can]}` : ''}
          {link.mode ? ` · dikirim ${LINK_MODE_LABEL[link.mode]}, ${link.packet} byte per paket` : ''}
          {link.fallbacks > 0 ? ' · paket besar ditolak printer, dipakai paket kecil' : ''}
          {link.retries > 0 ? ` · ${link.retries} paket dikirim ulang` : ''}
          {lastPrint ? '. ' : '.'}
        </>
      )}
      {lastPrint &&
        `Cetakan terakhir${lastPrint.ok ? '' : ' (gagal)'}: ${KB.format(lastPrint.bytes / 1024)} KB dalam ${KB.format(seconds)} detik` +
          (seconds > 0 ? ` (${KB.format(lastPrint.bytes / 1024 / seconds)} KB per detik).` : '.')}
    </p>
  );
}

const TIME = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Prints that broke off and printers that went away, newest first, so staff can
 * tell a loose cable (cut off at random) from a printer that gives up on heavy
 * black designs (cut off where the frame is darkest).
 */
function PrintProblems() {
  const problems = useStore(printProblems);
  return (
    <section class="panel span">
      <div class="card-head">
        <h2>Masalah cetak terakhir</h2>
        {problems.length > 0 && (
          <button class="btn small" onClick={() => printProblems.set([])}>
            Kosongkan
          </button>
        )}
      </div>
      {problems.length === 0 ? (
        <p class="hint">Belum ada. Cetakan yang terputus di tengah atau printer yang tiba-tiba lepas akan tercatat di sini.</p>
      ) : (
        <>
          <ul class="problems">
            {problems.map((problem) => (
              <li key={problem.at}>
                <span class="mono">{TIME.format(problem.at)}</span>
                <span>
                  {KIND_LABEL[problem.kind]}
                  {problem.device ? ` · ${problem.device}` : ''}
                  {problem.progress !== null ? ` · terhenti di ${Math.round(problem.progress * 100)}%` : ''}
                </span>
                <span class="hint">
                  {problem.message}
                  {problem.link ? ` (${problem.link})` : ''}
                </span>
              </li>
            ))}
          </ul>
          <p class="hint">
            Cetakan berikutnya setelah yang terputus diawali sedikit kertas kosong: itu menyelesaikan gambar yang terpotong, supaya
            struk berikutnya tidak keluar sebagai huruf acak. Kalau sering terputus lewat USB: pakai kabel OTG yang pendek dan
            kokoh, pastikan adaptor listrik printer bawaannya (bukan colokan USB), dan coba mode Stabil di atas. Kalau selalu
            terhenti di frame yang banyak hitamnya, kemungkinan daya printer kurang saat memanaskan banyak titik sekaligus.
          </p>
        </>
      )}
      <p class="hint">
        Cetakan Bluetooth yang berubah jadi huruf acak di tengah struk tidak tercatat di sini, karena printer tidak memberi tahu
        saat ia kehilangan data. Kalau itu terjadi: turunkan kecepatan kirim Bluetooth di atas, atau pakai jenis koneksi Serial
        kalau printernya juga punya Bluetooth biasa.
      </p>
    </section>
  );
}
