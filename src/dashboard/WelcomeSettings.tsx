import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check, Segmented, Slider, TextField } from '../admin/fields';
import type { OutletConfig } from '../lib/cloud/shared';
import { DEFAULT_SETTINGS, type WelcomeAlign, type WelcomeBackground, type WelcomeLayout, type WelcomePlace, type WelcomeSettings } from '../lib/settings';
import {
  fitsBackground,
  fitStart,
  MAX_VEIL,
  mediaKind,
  MIN_START,
  PREVIEW_ADDRESS,
  PREVIEW_MESSAGE,
  PREVIEW_READY,
  PREVIEW_START,
  startOf,
  WELCOME_FILES,
  type StartArea,
  type WelcomePreviewMessage,
} from '../lib/welcome';
import { toast } from '../ui/components';
import type { OwnerApi } from './api';
import { decodePicture, redrawPicture } from './pictures';
import { describe, useLoad } from './ui';

const BACKGROUNDS: { value: WelcomeBackground; label: string }[] = [
  { value: 'theme', label: 'Tema bawaan' },
  { value: 'color', label: 'Warna' },
  { value: 'image', label: 'Gambar / GIF' },
  { value: 'video', label: 'Video' },
];

const LAYOUTS: { value: WelcomeLayout; label: string }[] = [
  { value: 'template', label: 'Template' },
  { value: 'custom', label: 'Desain sendiri' },
];

const ACROSS: { value: WelcomeAlign; label: string }[] = [
  { value: 'left', label: 'kiri' },
  { value: 'center', label: 'tengah' },
  { value: 'right', label: 'kanan' },
];

const DOWN: { value: WelcomePlace; label: string }[] = [
  { value: 'top', label: 'atas' },
  { value: 'middle', label: 'tengah' },
  { value: 'bottom', label: 'bawah' },
];

/** The tablet's screen the preview is drawn at, before it is scaled down to fit the page. */
const SCREEN = { wide: { width: 1280, height: 800 }, upright: { width: 800, height: 1280 } };
/** An upright preview is no taller than this, so the controls beside it stay in view. */
const MAX_PREVIEW_HEIGHT = 560;

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('id-ID', { maximumFractionDigits: 1 })} MB`;

/** Where one spot on the 3 × 3 grid is, said in words. */
function spotName(align: WelcomeAlign, place: WelcomePlace): string {
  if (align === 'center' && place === 'middle') return 'Tengah layar';
  const across = ACROSS.find((entry) => entry.value === align)!.label;
  const down = DOWN.find((entry) => entry.value === place)!.label;
  return `${across[0].toUpperCase()}${across.slice(1)} ${down}`;
}

/**
 * A photo straight from a phone or camera is far bigger than a tablet screen needs: it is scaled down and saved as
 * WebP before upload. A GIF is sent as it is, or it would stop moving.
 */
async function shrinkPicture(file: File): Promise<File> {
  if (file.type === 'image/gif') return file;
  try {
    const image = await decodePicture(file);
    if (Math.max(image.naturalWidth, image.naturalHeight) <= 2560 && file.size <= 1.5 * 1024 * 1024) return file;
    const blob = await redrawPicture(image, 2560, 'image/webp', 0.86);
    return blob.size < file.size ? new File([blob], blob.type === 'image/webp' ? 'latar.webp' : 'latar.jpg', { type: blob.type }) : file;
  } catch {
    // Not decodable here: the upload says whether it can be used.
    return file;
  }
}

/**
 * The franchise's welcome screen: how it looks on its tablets, and everything about it that can be changed. The page
 * holds whether a file is uploading, so that it is never saved (or its changes thrown away) half-way through one, and
 * no file is picked while it saves.
 */
export function WelcomeSettingsPanel({
  api,
  draft,
  edit,
  saving,
  uploading,
  setUploading,
}: {
  api: OwnerApi;
  draft: OutletConfig;
  edit: (change: (next: OutletConfig) => void) => void;
  saving: boolean;
  uploading: boolean;
  setUploading: (on: boolean) => void;
}) {
  const welcome = draft.welcome;
  const [upright, setUpright] = useState(false);
  // The platform's mark, which every guest screen carries, so that the preview carries it too.
  const platform = useLoad(() => api.getPlatform(), [api]);
  const set = (change: (next: WelcomeSettings) => void) => edit((d) => change(d.welcome));
  const withFile = welcome.background === 'image' || welcome.background === 'video';
  // The file this background shows: one of the other kind (kept from before) is no file for it.
  const backgroundFile = withFile && welcome.media && fitsBackground(welcome.media, welcome.background) ? welcome.media : '';

  // The file stays when the background changes: a picture is no video's file (nothing shows, and tablets keep the
  // theme until one is uploaded), but it is kept to go back to. Only "Kembalikan ke tampilan bawaan" lets go of it.
  const pickBackground = (next: WelcomeBackground) => set((w) => void (w.background = next));

  // A design of the franchise's own (made outside) fills the screen; the booth only adds the start button: unseen, over
  // the one drawn in the design, or drawn by the booth where the design has none. It is a picture or a video.
  const custom = welcome.layout === 'custom';
  const pickLayout = (next: WelcomeLayout) =>
    set((w) => {
      w.layout = next;
      if (next === 'custom' && w.background !== 'image' && w.background !== 'video') w.background = w.media && mediaKind(w.media) === 'video' ? 'video' : 'image';
    });
  const moveStart = (change: Partial<StartArea>) =>
    set((w) => {
      const area = fitStart({ ...startOf(w), ...change }, startOf(w));
      w.startX = area.x;
      w.startY = area.y;
      w.startW = area.w;
      w.startH = area.h;
    });
  // Dragged in the preview only where it shows: with the file on the screen, and by someone who may change it.
  const editStart = custom && backgroundFile !== '' && !api.readOnly;

  const upload = async (kind: 'image' | 'video', chosen: File) => {
    const rule = WELCOME_FILES[kind];
    if (!(rule.types as readonly string[]).includes(chosen.type)) return toast(`File ini tidak bisa dipakai. Pakai ${rule.label}.`);
    // The file this one takes the place of: removed at once if it was only tried on this page.
    const replacing = welcome.media;
    setUploading(true);
    try {
      const file = kind === 'image' ? await shrinkPicture(chosen) : chosen;
      if (file.size > rule.maxBytes) throw new Error(`File terlalu besar (${megabytes(file.size)}). Pakai ${rule.label}.`);
      const address = await api.uploadWelcomeMedia(file, replacing);
      set((w) => {
        w.background = kind;
        w.media = address;
      });
      toast('File terunggah. Tekan Simpan supaya tablet memakainya.');
    } catch (cause) {
      toast(describe(cause));
    }
    setUploading(false);
  };

  return (
    <section class="panel span">
      <h2>Layar sambutan tablet</h2>
      <p class="hint">
        Layar pertama yang dilihat tamu, sama di semua tablet {api.franchise.name}. Nama dan kalimatnya diatur di bagian Outlet; harga dan
        tombolnya mengikuti pengaturan di halaman ini. Setelah disimpan, tablet menyusul dalam satu-dua menit.
      </p>
      <div class="welcome-editor">
        <div class="welcome-look">
          <LivePreview draft={draft} franchise={api.franchise.name} platform={platform.data} upright={upright} editStart={editStart} onMoveStart={moveStart} />
          <PreviewPicker upright={upright} onChange={setUpright} />
        </div>

        <div class="welcome-controls">
          <Segmented
            label="Tampilan"
            value={welcome.layout}
            options={LAYOUTS}
            hint={
              custom
                ? 'Gambar atau videomu sendiri memenuhi layar. Aplikasi tidak menambahkan nama outlet atau harga di atasnya, hanya tombol mulai: yang sudah ada di desainmu, atau yang dibuat aplikasi.'
                : 'Aplikasi menggambar nama outlet, harga, dan tombol mulai di atas latar pilihanmu.'
            }
            onChange={pickLayout}
          />
          <Segmented
            label={custom ? 'Desainmu berupa' : 'Latar'}
            value={welcome.background}
            options={custom ? BACKGROUNDS.filter((entry) => entry.value === 'image' || entry.value === 'video') : BACKGROUNDS}
            onChange={pickBackground}
          />
          {welcome.background === 'color' && (
            <label class="field">
              <span>Warna latar</span>
              <input type="color" value={welcome.color} onInput={(event) => set((w) => void (w.color = event.currentTarget.value))} />
            </label>
          )}
          {withFile && (
            <div class="field">
              <span>{welcome.background === 'video' ? 'Video latar' : 'Gambar latar'}</span>
              <div class="row">
                <label class={`btn small ${uploading || saving || api.readOnly ? 'disabled' : ''}`}>
                  {uploading ? 'Mengunggah…' : backgroundFile ? 'Ganti file' : 'Pilih file'}
                  <input
                    type="file"
                    hidden
                    disabled={uploading || saving || api.readOnly}
                    accept={WELCOME_FILES[welcome.background as 'image' | 'video'].types.join(',')}
                    onChange={(event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0];
                      input.value = '';
                      if (file) void upload(welcome.background as 'image' | 'video', file);
                    }}
                  />
                </label>
                {backgroundFile && <span class="hint">{backgroundFile.split(/[?#]/)[0].split('/').pop()}</span>}
              </div>
              <small class="hint">
                {WELCOME_FILES[welcome.background as 'image' | 'video'].label}.{' '}
                {welcome.background === 'video'
                  ? 'Diputar berulang tanpa suara. Video pendek (10–20 detik) lebih cepat sampai di tablet.'
                  : 'Foto besar dikecilkan dulu supaya cepat sampai di tablet; GIF dikirim apa adanya.'}{' '}
                Tablet menyimpan salinannya, jadi tetap tampil saat internet putus.
                {custom && ' Buat desain seukuran layar tablet (misalnya 1280 × 800 untuk tablet mendatar): di layar yang bentuknya lain, tepinya terpotong.'}
              </small>
              {!backgroundFile && (
                <p class="banner">
                  {custom ? 'Belum ada file. Sampai ada, tablet memakai template dengan latar tema bawaan.' : 'Belum ada file. Sampai ada, tablet memakai latar tema bawaan.'}
                </p>
              )}
            </div>
          )}
          {custom && (
            <>
              <Segmented
                label="Tombol mulai"
                value={welcome.startShown ? 'drawn' : 'unseen'}
                options={[
                  { value: 'unseen', label: 'Sudah ada di desain' },
                  { value: 'drawn', label: 'Dibuat aplikasi' },
                ]}
                hint={
                  welcome.startShown
                    ? 'Aplikasi menggambar tombolnya di atas desainmu, dengan tulisan dan warna pilihanmu.'
                    : 'Tombolnya tidak digambar aplikasi: tamu mengetuk tombol yang sudah ada pada desainmu.'
                }
                onChange={(v) => set((w) => void (w.startShown = v === 'drawn'))}
              />
              {welcome.startShown && (
                <>
                  <TextField
                    label="Tulisan tombol"
                    value={welcome.button}
                    placeholder={DEFAULT_SETTINGS.welcome.button}
                    onChange={(v) => set((w) => void (w.button = v))}
                  />
                  <div class="start-sliders">
                    <label class="field">
                      <span>Warna tombol</span>
                      <input type="color" value={welcome.startColor} onInput={(event) => set((w) => void (w.startColor = event.currentTarget.value))} />
                    </label>
                    <label class="field">
                      <span>Warna tulisan</span>
                      <input type="color" value={welcome.startInk} onInput={(event) => set((w) => void (w.startInk = event.currentTarget.value))} />
                    </label>
                  </div>
                </>
              )}
              <div class="field">
                <span>Letak dan ukuran tombol</span>
                <small class="hint">
                  {welcome.startShown
                    ? 'Geser tombolnya di pratinjau ke tempat yang kamu mau, dan tarik bulatan di sudut kanan bawahnya untuk mengubah ukurannya; tulisannya ikut membesar. Garis putus-putus hanya terlihat di sini, tidak di tablet.'
                    : 'Geser kotak bertuliskan “Tombol mulai” di pratinjau ke atas tombol pada desainmu, dan tarik bulatan di sudut kanan bawahnya untuk mengubah ukurannya. Kotak itu hanya terlihat di sini, tidak di tablet, dan ikut menempel pada desainmu di tablet mendatar maupun tegak.'}
                </small>
                {!backgroundFile && <small class="hint">Unggah desainmu dulu; {welcome.startShown ? 'tombolnya' : 'kotaknya'} muncul di pratinjau setelah itu.</small>}
                <div class="start-sliders">
                  <Slider label="Dari kiri" value={welcome.startX} min={0} max={100 - welcome.startW} step={0.5} format={(v) => `${v}%`} onChange={(v) => moveStart({ x: v })} />
                  <Slider label="Dari atas" value={welcome.startY} min={0} max={100 - welcome.startH} step={0.5} format={(v) => `${v}%`} onChange={(v) => moveStart({ y: v })} />
                  <Slider label="Lebar" value={welcome.startW} min={MIN_START} max={100} step={0.5} format={(v) => `${v}%`} onChange={(v) => moveStart({ w: v })} />
                  <Slider label="Tinggi" value={welcome.startH} min={MIN_START} max={100} step={0.5} format={(v) => `${v}%`} onChange={(v) => moveStart({ h: v })} />
                </div>
              </div>
            </>
          )}
          {!custom && withFile && (
            <Slider
              label="Redupkan latar"
              value={welcome.veil}
              min={0}
              max={MAX_VEIL}
              step={5}
              format={(v) => `${v}%`}
              hint="Selapis warna di atas gambar atau video supaya tulisan tetap terbaca: gelap untuk tulisan terang, terang untuk tulisan gelap."
              onChange={(v) => set((w) => void (w.veil = v))}
            />
          )}
          {!custom && (
            <>
              <Segmented
                label="Warna tulisan"
                value={welcome.ink}
                options={[
                  { value: 'dark', label: 'Gelap' },
                  { value: 'light', label: 'Terang' },
                ]}
                hint={welcome.ink === 'light' ? 'Untuk latar gelap. Dengan tema bawaan, latarnya ikut menjadi gelap.' : 'Untuk latar terang.'}
                onChange={(v) => set((w) => void (w.ink = v))}
              />
              <div class="field">
                <span>Posisi tulisan: {spotName(welcome.align, welcome.place).toLowerCase()}</span>
                <div class="spot-grid" role="radiogroup" aria-label="Posisi tulisan">
                  {DOWN.map((down) =>
                    ACROSS.map((across) => {
                      const on = welcome.align === across.value && welcome.place === down.value;
                      return (
                        <button
                          key={`${across.value}-${down.value}`}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          aria-label={spotName(across.value, down.value)}
                          class={on ? 'on' : ''}
                          onClick={() =>
                            set((w) => {
                              w.align = across.value;
                              w.place = down.value;
                            })
                          }
                        />
                      );
                    }),
                  )}
                </div>
                <small class="hint">
                  {welcome.prints
                    ? 'Dengan contoh cetakan, tulisan dan cetakan berbagi layar: kanan memindahkan cetakan ke kiri. Di tablet tegak tulisannya di tengah, di atas cetakan.'
                    : 'Tanpa contoh cetakan, tulisan bisa diletakkan di mana saja di layar.'}
                </small>
              </div>
              <Check
                label="Contoh cetakan"
                hint="Tiga contoh struk dari frame pertama tablet, melayang di samping tulisan."
                checked={welcome.prints}
                onChange={(v) => set((w) => void (w.prints = v))}
              />
              <Check
                label="Pita biru"
                hint="Pita berliku yang membawa kalimat di bawah nama outlet."
                checked={welcome.ribbon}
                onChange={(v) => set((w) => void (w.ribbon = v))}
              />
              <TextField
                label="Label kecil di atas nama"
                hint="Kosongkan kalau tidak ingin ada."
                value={welcome.label}
                placeholder={DEFAULT_SETTINGS.welcome.label}
                onChange={(v) => set((w) => void (w.label = v))}
              />
              <TextField
                label="Tulisan tombol mulai"
                value={welcome.button}
                placeholder={DEFAULT_SETTINGS.welcome.button}
                onChange={(v) => set((w) => void (w.button = v))}
              />
            </>
          )}
          <div class="row">
            <button
              type="button"
              class="btn small"
              disabled={JSON.stringify(welcome) === JSON.stringify(DEFAULT_SETTINGS.welcome)}
              onClick={() => set((w) => Object.assign(w, structuredClone(DEFAULT_SETTINGS.welcome)))}
            >
              Kembalikan ke tampilan bawaan
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Which tablet the preview shows. Not made of form buttons: it changes nothing that is saved, so it keeps working
 * where the settings around it are switched off (an admin grup only looks).
 */
function PreviewPicker({ upright, onChange }: { upright: boolean; onChange: (upright: boolean) => void }) {
  const options = [
    { upright: false, label: 'Tablet mendatar' },
    { upright: true, label: 'Tablet tegak' },
  ];
  return (
    <div class="field">
      <span>Pratinjau</span>
      <div class="seg" role="radiogroup" aria-label="Pratinjau">
        {options.map((option) => {
          const on = option.upright === upright;
          return (
            <span
              key={option.label}
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              class={on ? 'on' : ''}
              onClick={() => onChange(option.upright)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onChange(option.upright);
                } else if (event.key.startsWith('Arrow')) {
                  // Two choices: any arrow goes to the other one.
                  event.preventDefault();
                  onChange(!option.upright);
                  const other = event.currentTarget.nextElementSibling ?? event.currentTarget.previousElementSibling;
                  (other as HTMLElement | null)?.focus();
                }
              }}
            >
              {option.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The welcome screen exactly as a tablet draws it: the booth itself runs in a frame on this same address, drawn at a
 * tablet's size and scaled down to the page, and is told what to show whenever something changes here.
 */
function LivePreview({
  draft,
  franchise,
  platform,
  upright,
  editStart,
  onMoveStart,
}: {
  draft: OutletConfig;
  franchise: string;
  platform: unknown;
  upright: boolean;
  /** The start area of a design of the franchise's own is dragged in the preview. */
  editStart: boolean;
  onMoveStart: (area: StartArea) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const latest = useRef({ draft, franchise, platform, editStart, onMoveStart });
  latest.current = { draft, franchise, platform, editStart, onMoveStart };
  const screen = upright ? SCREEN.upright : SCREEN.wide;
  const scale = width > 0 ? Math.min(width / screen.width, MAX_PREVIEW_HEIGHT / screen.height) : 0;

  const send = () => {
    const { draft: outlet, franchise: name, platform: shared, editStart: edit } = latest.current;
    const message: WelcomePreviewMessage = { type: PREVIEW_MESSAGE, outlet, franchise: name, platform: shared ?? undefined, editStart: edit };
    frame.current?.contentWindow?.postMessage(message, location.origin);
  };

  // The frame says when it can listen; until then nothing it is sent would arrive.
  useEffect(() => {
    const ready = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === PREVIEW_READY) send();
      // The start area was dragged or resized in the preview. Numbers only, and fitted to the picture again here.
      else if (event.data?.type === PREVIEW_START && latest.current.editStart) {
        const { x, y, w, h } = event.data as Record<string, unknown>;
        if ([x, y, w, h].every((value) => typeof value === 'number' && Number.isFinite(value))) latest.current.onMoveStart(fitStart({ x, y, w, h }));
      }
    };
    window.addEventListener('message', ready);
    return () => window.removeEventListener('message', ready);
  }, []);

  useEffect(send, [draft, franchise, platform, editStart]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div class={`welcome-preview${editStart ? ' editing' : ''}`} ref={box} style={{ height: `${Math.round(screen.height * scale)}px` }}>
      <iframe
        ref={frame}
        src={`${location.pathname}${PREVIEW_ADDRESS}`}
        title="Pratinjau layar sambutan"
        tabIndex={-1}
        style={{
          width: `${screen.width}px`,
          height: `${screen.height}px`,
          left: `${Math.max(0, (width - screen.width * scale) / 2)}px`,
          transform: `scale(${scale})`,
        }}
      />
    </div>
  );
}
