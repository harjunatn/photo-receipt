import { CardFlow } from '../ui/CardFlow';
import { useEffect, useRef, useState } from 'preact/hooks';
import { NumberField, TextField } from '../admin/fields';
import { AI_EDIT_COST_RP, MAX_OFFLINE_HOURS, type PlatformConfig } from '../lib/cloud/shared';
import { formatRupiah } from '../lib/settings';
import { toast } from '../ui/components';
import type { AdminApi, AiExamples, AiStatus } from './api';
import type { AdminPageProps } from './Dashboard';
import { redrawPicture } from './pictures';
import { PlanEditor } from './PlanEditor';
import { LoadState, PageHead, describe, useLoad } from './ui';

/** The sample photo is kept like a guest's own photo for the AI (session.ts); each example is no bigger than a phone shows it. */
const SAMPLE_SIDE = 1280;
const EXAMPLE_SIDE = 480;

/** What the platform owner sets once for every franchise: the platform's name and where it shows on booths and receipts. */
export function PlatformSettings({ admin }: AdminPageProps) {
  const load = useLoad(() => admin.getPlatform(), [admin]);
  const [draft, setDraft] = useState<PlatformConfig | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (load.data) setDraft({ ...load.data });
  }, [load.data]);

  if (!draft) {
    return (
      <>
        <PageHead title="Pengaturan platform" lead="Berlaku untuk semua franchise." />
        <LoadState load={load} />
      </>
    );
  }

  const dirty = JSON.stringify(draft) !== JSON.stringify(load.data);
  const save = async () => {
    setBusy(true);
    try {
      await admin.savePlatform(draft);
      toast('Disimpan. Semua tablet mengikutinya dalam satu-dua menit, saat tidak ada tamu.');
      load.reload();
    } catch (cause) {
      toast(describe(cause));
    }
    setBusy(false);
  };

  return (
    <>
      <PageHead title="Pengaturan platform" lead="Berlaku untuk semua franchise. Franchise tidak bisa mengubah atau menghapusnya.">
        {dirty && (
          <button class="btn small" disabled={busy} onClick={() => setDraft({ ...load.data! })}>
            Batalkan perubahan
          </button>
        )}
        <button class="btn small primary" disabled={busy || !dirty || !draft.name.trim()} onClick={() => void save()}>
          {busy ? 'Menyimpan…' : dirty ? 'Simpan' : 'Tersimpan'}
        </button>
      </PageHead>

      <CardFlow minWidth={420}>
        <section class="panel">
          <h2>Merek platform</h2>
          <TextField label="Nama platform" hint="Tampil di dashboard ini dan di halaman unduh foto tamu." value={draft.name} onChange={(v) => setDraft({ ...draft, name: v })} />
          <TextField
            label="Tulisan kecil di layar tamu"
            hint="Muncul di pojok layar setiap tablet. Kosongkan kalau tidak ingin ada."
            value={draft.watermark}
            placeholder="didukung oleh Hello Snaply"
            onChange={(v) => setDraft({ ...draft, watermark: v })}
          />
          <TextField
            label="Baris paling bawah struk"
            hint="Tercetak di setiap struk semua franchise, ikut di foto yang diunduh dan di versi korannya. Tulis sebagai keterangan, bukan merek kedua, supaya franchise yang punya merek sendiri tidak terlihat punya dua akun. Kosongkan kalau tidak ingin ada."
            value={draft.receiptLine}
            placeholder="in collaboration with @hellosnaply"
            onChange={(v) => setDraft({ ...draft, receiptLine: v })}
          />
        </section>

        <section class="panel">
          <h2>Titip saldo</h2>
          <p class="hint">
            Potongan dari tiap QRIS yang dibayar lewat akun DOKU platform, sama untuk semua franchise titip saldo. Contoh: tamu membayar{' '}
            {formatRupiah(25_000)}, franchise menerima <b>{formatRupiah(Math.max(0, 25_000 - draft.wallet.dokuFee - draft.wallet.platformFee))}</b> di
            dompetnya.
          </p>
          <NumberField
            label="Biaya DOKU per transaksi (Rp)"
            hint="Yang dipotong DOKU dari tiap QRIS. Samakan dengan tarif di akun DOKU-mu."
            value={draft.wallet.dokuFee}
            min={0}
            max={100_000}
            onChange={(v) => setDraft({ ...draft, wallet: { ...draft.wallet, dokuFee: Math.round(v) } })}
          />
          <NumberField
            label="Biaya platform per transaksi (Rp)"
            hint="Pendapatanmu dari tiap QRIS titipan."
            value={draft.wallet.platformFee}
            min={0}
            max={100_000}
            onChange={(v) => setDraft({ ...draft, wallet: { ...draft.wallet, platformFee: Math.round(v) } })}
          />
          <NumberField
            label="Jarak antar pencairan (hari)"
            hint="Franchise bisa mengajukan pencairan sekali tiap sekian hari. Isi 0 kalau boleh kapan saja."
            value={draft.wallet.payoutDays}
            min={0}
            max={365}
            onChange={(v) => setDraft({ ...draft, wallet: { ...draft.wallet, payoutDays: Math.round(v) } })}
          />
          <p class="hint">
            Perubahan biaya berlaku untuk QRIS yang dibuat sesudahnya; transaksi yang sudah ada tetap memakai biaya saat itu. Franchise
            memilih titip saldo sendiri di Pengaturan-nya dan menyetujui biaya yang berlaku saat itu; kamu bisa menghentikannya untuk satu
            franchise di menu <b>Franchise</b> → <b>Atur</b>. Pengajuan pencairan masuk ke menu <b>Pencairan</b>.
          </p>
        </section>

        <section class="panel">
          <h2>Langganan</h2>
          <NumberField
            label="Masa tenggang (hari)"
            hint="Berapa hari booth masih berjalan setelah tanggal langganan lewat. Selama itu dashboard franchise menampilkan peringatan; sesudahnya booth berhenti menerima tamu sampai langganan diperpanjang."
            value={draft.graceDays}
            min={0}
            max={60}
            onChange={(v) => setDraft({ ...draft, graceDays: Math.round(v) })}
          />
          <p class="hint">Tanggal langganan tiap franchise diatur di menu Franchise → Atur.</p>
          <NumberField
            label="Batas offline tablet (jam)"
            hint="Tablet yang tidak tersambung ke dashboard lebih lama dari ini berhenti menerima tamu sampai tersambung lagi. Satu booth hanya aktif di satu perangkat (memasang di perangkat kedua memutus yang pertama); batas ini mencegah perangkat pertama terus dipakai dengan internet dimatikan. Isi 0 kalau tidak dibatasi."
            value={draft.offlineHours}
            min={0}
            max={MAX_OFFLINE_HOURS}
            onChange={(v) => setDraft({ ...draft, offlineHours: Math.round(v) })}
          />
        </section>

        <PlanEditor admin={admin} />

        <section class="panel span">
          <h2>Edit foto AI</h2>
          <p class="hint">
            Di halaman unduh, tamu bisa meminta satu fotonya digambar ulang oleh AI (kartun 3D, anime, komik, cat air, atau karikatur),
            gratis 1 kali per sesi. Tiap hasil dibayar dari API key Gemini milikmu: sekitar {formatRupiah(AI_EDIT_COST_RP.low)} sampai{' '}
            {formatRupiah(AI_EDIT_COST_RP.high)} per foto, tergantung modelnya.
          </p>
          <p class="hint">
            Fitur ini dinyalakan per franchise, beserta batas bulanannya: menu <b>Franchise</b> → <b>Atur</b> → <b>Edit foto AI</b>.
          </p>
          <AiPanel admin={admin} />
          <AiExamplesPanel admin={admin} />
        </section>
      </CardFlow>
    </>
  );
}

/** What that many AI versions cost, as the range the price per photo falls in. */
export function costRange(count: number): string {
  return `${formatRupiah(count * AI_EDIT_COST_RP.low)} – ${formatRupiah(count * AI_EDIT_COST_RP.high)}`;
}

/** Whether the server is ready to make AI versions (the key, checked with Google on request), and what was made this month. */
function AiPanel({ admin }: { admin: AdminApi }) {
  const status = useLoad(() => admin.aiStatus(false), [admin]);
  const usage = useLoad(() => admin.aiUsage(), [admin]);
  const [checked, setChecked] = useState<AiStatus['check'] | null>(null);
  const [checking, setChecking] = useState(false);

  const check = async () => {
    setChecking(true);
    try {
      setChecked((await admin.aiStatus(true)).check ?? null);
    } catch (cause) {
      setChecked({ ok: false, message: describe(cause) });
    }
    setChecking(false);
  };

  return (
    <div class="admin-grid" style={{ margin: 0 }}>
      <div class="panel">
        <h2>API key Gemini</h2>
        {status.error ? (
          <p class="banner err">{status.error}</p>
        ) : !status.data ? (
          <div class="spinner" />
        ) : (
          <>
            {!status.data.has_key ? (
              <p class="banner err">
                API key belum diisi, jadi tamu franchise yang fiturnya menyala akan melihat “Versi AI sedang tidak tersedia”. Isi di Supabase →
                Edge Functions → Secrets dengan nama <b class="mono">GEMINI_API_KEY</b>, lalu muat ulang halaman ini. Kuncinya hanya disimpan di
                server dan tidak pernah tampil di sini.
              </p>
            ) : (
              <p class="hint">
                API key sudah terisi di server (isinya tidak ditampilkan). Model <b class="mono">{status.data.model}</b>, ukuran hasil{' '}
                <b>{status.data.image_size}</b>.
              </p>
            )}
            {!status.data.storage && <p class="banner err">Penyimpanan hasil foto (Cloudflare R2) belum disiapkan, jadi hasil AI belum punya tempat.</p>}
            {status.data.has_key && (
              <div class="row">
                <button type="button" class="btn small" disabled={checking} onClick={() => void check()}>
                  {checking ? 'Memeriksa…' : 'Periksa API key'}
                </button>
                <span class="hint">Bertanya ke Google apakah kuncinya diterima. Gratis, tidak membuat gambar.</span>
              </div>
            )}
            {checked && <p class={`banner ${checked.ok ? 'ok' : 'err'}`}>{checked.message}</p>}
          </>
        )}
      </div>
      <div class="panel">
        <h2>Pemakaian bulan ini</h2>
        {usage.error ? (
          <p class="banner err">{usage.error}</p>
        ) : !usage.data ? (
          <div class="spinner" />
        ) : (
          <>
            <p class="hint">
              <b>{usage.data.done.toLocaleString('id-ID')}</b> versi AI dibuat, kira-kira <b>{costRange(usage.data.done)}</b>. Angka pastinya ada
              di tagihan Google.{' '}
              {usage.data.failed > 0 ? `${usage.data.failed.toLocaleString('id-ID')} percobaan gagal (tidak memakai jatah tamu).` : ''}
            </p>
            {usage.data.franchises.map((row) => (
              <div class="member" key={row.id}>
                <span>{row.name}</span>
                <span class="hint">
                  {row.done.toLocaleString('id-ID')} foto · {costRange(row.done)}
                </span>
              </div>
            ))}
            {usage.data.last_error && (
              <p class="hint">
                Kegagalan terakhir: <span class="mono">{usage.data.last_error}</span>
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The pictures on the guest page's style buttons: one sample photo, drawn in every style with the platform's own key,
 * so guests see what they will get before they choose. Never made from a guest's photo.
 */
function AiExamplesPanel({ admin }: { admin: AdminApi }) {
  const load = useLoad(() => admin.aiExamples(), [admin]);
  const status = useLoad(() => admin.aiStatus(false), [admin]);
  const [shown, setShown] = useState<AiExamples | null>(null);
  /** What is being drawn or saved now: 'sample', a style id, or '' when nothing. */
  const [working, setWorking] = useState('');
  // One job at a time, also for a second click that lands before the page shows the first one (each draw is paid).
  const busy = useRef(false);

  useEffect(() => {
    if (load.data) setShown(load.data);
  }, [load.data]);

  if (load.error || !shown) {
    return (
      <div class="panel">
        <h2>Contoh gaya untuk tamu</h2>
        {load.error ? <p class="banner err">{load.error}</p> : <div class="spinner" />}
      </div>
    );
  }

  const canDraw = status.data?.has_key === true && !working;
  const missing = shown.styles.filter((style) => !style.example);
  const toMake = missing.length + (shown.sample ? 0 : 1);

  const keep = (style: string, address: string) =>
    setShown((now) =>
      !now ? now : style === 'sample' ? { ...now, sample: address } : { ...now, styles: now.styles.map((entry) => (entry.id === style ? { ...entry, example: address } : entry)) },
    );

  const saveSample = async (picture: Blob) => {
    setWorking('sample');
    const address = await admin.aiSaveExample('sample', await redrawPicture(picture, SAMPLE_SIDE, 'image/jpeg', 0.86));
    keep('sample', address);
    return address;
  };

  const drawStyle = async (id: string, sample: Blob) => {
    setWorking(id);
    const drawn = await admin.aiDrawExample(id, sample);
    keep(id, await admin.aiSaveExample(id, await redrawPicture(drawn, EXAMPLE_SIDE, 'image/webp', 0.82)));
  };

  /** The sample photo as a file again, to send with each style. */
  const sampleFile = async (address: string) => {
    const response = await fetch(address);
    if (!response.ok) throw new Error('Foto contoh tidak bisa diambil lagi. Buat atau unggah foto contoh baru.');
    return await response.blob();
  };

  /** Does one job, shown as `first` from the start; nothing else can start until it ends. */
  const run = async (first: string, work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(first);
    try {
      await work();
    } catch (cause) {
      toast(describe(cause));
    }
    busy.current = false;
    setWorking('');
  };

  /** The sample first if there is none, then the styles in `ids`, one after another: each is one request to the AI. */
  const make = (ids: string[]) =>
    run(shown.sample ? (ids[0] ?? '') : 'sample', async () => {
      let sample = shown.sample;
      if (!sample) sample = await saveSample(await admin.aiDrawExample(null, null));
      const photo = await sampleFile(sample);
      for (const id of ids) await drawStyle(id, photo);
      toast('Contoh tersimpan. Tamu langsung melihatnya.');
    });

  const newSample = () =>
    run('sample', async () => {
      await saveSample(await admin.aiDrawExample(null, null));
      toast('Foto contoh tersimpan. Buat ulang contoh gayanya supaya semua dari foto ini.');
    });

  const upload = (file: File) =>
    run('sample', async () => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Pakai foto JPG, PNG atau WebP.');
      await saveSample(file);
      toast('Foto contoh tersimpan. Buat ulang contoh gayanya supaya semua dari foto ini.');
    });

  const clear = (id: string) =>
    run(id, async () => {
      await admin.aiClearExample(id);
      keep(id, '');
    });

  return (
    <div class="panel">
      <h2>Contoh gaya untuk tamu</h2>
      <p class="hint">
        Di halaman unduh, tiap tombol gaya menampilkan contohnya: satu foto contoh yang digambar ulang dalam gaya itu. Tiap gambar dibuat
        dengan API key Gemini-mu (sekitar {costRange(1)}) dan tidak dihitung di pemakaian franchise. Jangan pakai foto tamu; pakai orang
        fiktif buatan AI, atau foto yang memang boleh dipakai.
      </p>
      {status.data && !status.data.has_key && <p class="banner err">Isi API key Gemini dulu (lihat di atas) supaya contohnya bisa dibuat.</p>}
      <div class="ai-examples">
        <figure class="ai-example">
          {shown.sample ? <img src={shown.sample} alt="Foto contoh" /> : <div class="ai-example-blank">{working === 'sample' ? <div class="spinner" /> : 'Belum ada'}</div>}
          <figcaption>Foto contoh</figcaption>
          <div class="row">
            <button type="button" class="btn small" disabled={!canDraw} onClick={() => void newSample()}>
              {working === 'sample' ? 'Menggambar…' : shown.sample ? 'Buat ulang' : 'Buat dengan AI'}
            </button>
            <label class={`btn small ${working ? 'disabled' : ''}`}>
              Unggah
              <input
                type="file"
                hidden
                accept="image/jpeg,image/png,image/webp"
                disabled={Boolean(working)}
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = '';
                  if (file) void upload(file);
                }}
              />
            </label>
          </div>
        </figure>
        {shown.styles.map((style) => (
          <figure class="ai-example" key={style.id}>
            {style.example ? (
              <img src={style.example} alt={`Contoh ${style.label}`} />
            ) : (
              <div class="ai-example-blank">{working === style.id ? <div class="spinner" /> : 'Belum ada'}</div>
            )}
            <figcaption>{style.label}</figcaption>
            <div class="row">
              <button type="button" class="btn small" disabled={!canDraw} onClick={() => void make([style.id])}>
                {working === style.id ? 'Menggambar…' : style.example ? 'Buat ulang' : 'Buat'}
              </button>
              {style.example && (
                <button type="button" class="btn small danger" disabled={Boolean(working)} onClick={() => void clear(style.id)}>
                  Hapus
                </button>
              )}
            </div>
          </figure>
        ))}
      </div>
      <div class="row">
        {toMake > 0 ? (
          <button type="button" class="btn primary" disabled={!canDraw} onClick={() => void make(missing.map((style) => style.id))}>
            {working ? 'Sedang menggambar…' : `Buat ${toMake} gambar yang belum ada`}
          </button>
        ) : (
          <button type="button" class="btn" disabled={!canDraw} onClick={() => void make(shown.styles.map((style) => style.id))}>
            {working ? 'Sedang menggambar…' : 'Buat ulang semua gaya'}
          </button>
        )}
        <span class="hint">
          Sekitar {costRange(toMake > 0 ? toMake : shown.styles.length)}. Satu gambar bisa makan waktu sampai satu menit; biarkan halaman ini
          terbuka.
        </span>
      </div>
    </div>
  );
}
