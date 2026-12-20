import { useEffect, useState } from 'preact/hooks';
import { pairingStore, subscriptionStore } from '../lib/cloud/device';
import { boothTitle, cloudConfigured, ribbonText, subscriptionState } from '../lib/cloud/shared';
import { usePrinter } from '../lib/printer/manager';
import { activeFrames } from '../lib/receipt/frames';
import { useFramePreviews } from '../lib/receipt/previews';
import { formatRupiah, useSettings, type Settings } from '../lib/settings';
import { useStore } from '../lib/store';
import { useWelcomeMedia, veilColor } from '../lib/welcome';

interface Props {
  onStart: () => void;
  onAdmin: () => void;
}

/**
 * The band of the brand's own posters. On a tablet lying on its side it comes down from the top of the
 * screen and leaves through the right edge; on one standing upright it crosses the lower half from the
 * left edge to the right, below the title. With the words on the right, the band runs down the left side
 * instead (the same curve mirrored, drawn from its other end so its words still read left to right).
 */
const RIBBONS = [
  {
    id: 'wide',
    viewBox: '0 0 700 800',
    fit: 'xMaxYMid slice',
    path: 'M130 -70C130 110 220 150 380 150C560 150 640 220 640 310C640 410 540 440 400 440C260 440 200 500 200 570C200 660 320 684 480 684L780 684',
  },
  {
    id: 'mirror',
    viewBox: '0 0 700 800',
    fit: 'xMinYMid slice',
    path: 'M-80 684L220 684C380 684 500 660 500 570C500 500 440 440 300 440C160 440 60 410 60 310C60 220 140 150 320 150C480 150 570 110 570 -70',
  },
  {
    id: 'tall',
    viewBox: '0 0 800 740',
    fit: 'xMidYMax slice',
    path: 'M-80 90C180 40 470 60 600 130C730 200 740 330 590 380C430 430 250 400 170 470C80 550 150 630 330 630L900 630',
  },
];

/** A background video plays by itself only without sound; this makes sure of both, whatever the browser decided first. */
function playMuted(video: HTMLVideoElement | null): void {
  if (!video) return;
  video.muted = true;
  void video.play().catch(() => undefined);
}

/** Why the booth cannot take a guest yet, or 'ready' when it can. */
export type AttractState = 'unconfigured' | 'unpaired' | 'expired' | 'suspended' | 'no-prices' | 'ready';

/** The idle screen guests see first: what this is, what it costs, and one big button. */
export function Attract({ onStart, onAdmin }: Props) {
  const settings = useSettings();
  const printer = usePrinter();
  const pairing = useStore(pairingStore);
  const subscribed = useStore(subscriptionStore);
  const subscription = subscriptionState(subscribed);
  // A booth's own package ends at a minute, not at midnight: look again when it does, so the button goes with it.
  const [, lookAgain] = useState(0);
  const endsAt = subscribed?.perBooth && subscribed.boothUntil ? Date.parse(subscribed.boothUntil) : 0;
  useEffect(() => {
    const wait = endsAt - Date.now();
    if (!(wait > 0) || wait > 24 * 3_600_000) return;
    const timer = setTimeout(() => lookAgain((n) => n + 1), wait + 1000);
    return () => clearTimeout(timer);
  }, [endsAt]);
  const hasPrices = settings.packages.some((p) => p.active);
  const state: AttractState = !cloudConfigured
    ? 'unconfigured'
    : pairing === null
      ? 'unpaired'
      : subscription === 'expired' || subscription === 'suspended'
        ? subscription
        : hasPrices
          ? 'ready'
          : 'no-prices';
  const title = boothTitle(settings, pairing ? (pairing.franchise ?? '') : null);
  const printerDot = printer.status === 'connected' || printer.status === 'printing' ? 'on' : printer.status === 'connecting' ? 'busy' : '';

  return (
    <AttractView
      settings={settings}
      title={title}
      state={state}
      ownPackage={subscribed?.perBooth === true}
      printerDot={printerDot}
      onStart={onStart}
      onAdmin={onAdmin}
    />
  );
}

/**
 * The welcome screen itself, drawn only from what it is given: the booth passes its own settings, and the
 * dashboard's preview passes the arrangement being edited.
 */
export function AttractView(props: {
  settings: Settings;
  title: string;
  state: AttractState;
  /** This booth runs on a package of its own, so a stopped booth is told where to switch one on. */
  ownPackage?: boolean;
  printerDot: '' | 'on' | 'busy';
  onStart: () => void;
  onAdmin: () => void;
  /** The dashboard's preview: nothing is kept in this browser. */
  preview?: boolean;
}) {
  const { settings, title, state } = props;
  const welcome = settings.welcome;
  // A tablet serving nobody shows the plain booth: no franchise's file is fetched for it (also not in the moment before
  // the settings of the franchise it just left are cleared).
  const withFile = state !== 'unpaired' && (welcome.background === 'image' || welcome.background === 'video');
  const loaded = useWelcomeMedia(withFile ? welcome.media : '', !props.preview);
  // A file the browser cannot show (removed from the server, say) leaves the theme as it is, without a veil over nothing.
  const [broken, setBroken] = useState('');
  const media = loaded === broken ? '' : loaded;
  const showcase = activeFrames(settings.frames.active).slice(0, 3);
  // The sample prints are only drawn when they are shown.
  const previews = useFramePreviews(welcome.prints ? showcase : [], settings);
  const prices = settings.packages.filter((p) => p.active).map((p) => p.price);
  const veil = veilColor(welcome);
  // With the words on the right, the band comes down the left side.
  const ribbons = RIBBONS.filter((ribbon) => (welcome.align === 'right' ? ribbon.id !== 'wide' : ribbon.id !== 'mirror'));
  const classes = [
    'screen',
    'attract',
    `welcome-${welcome.align}`,
    `welcome-${welcome.place}`,
    `ink-${welcome.ink}`,
    welcome.prints ? '' : 'no-prints',
    welcome.background === 'theme' ? '' : 'own-background',
  ];

  return (
    <div class={classes.filter(Boolean).join(' ')} style={welcome.background === 'color' ? { background: welcome.color } : undefined}>
      {media && welcome.background === 'image' && <img class="attract-media" src={media} alt="" aria-hidden="true" onError={() => setBroken(media)} />}
      {media && welcome.background === 'video' && (
        <video class="attract-media" src={media} autoplay muted loop playsinline aria-hidden="true" ref={playMuted} onError={() => setBroken(media)} />
      )}
      {veil && media && <div class="attract-veil" style={{ background: veil }} aria-hidden="true" />}
      {welcome.ribbon &&
        ribbons.map((ribbon) => (
          <svg key={ribbon.id} class={`ribbon ${ribbon.id}`} viewBox={ribbon.viewBox} preserveAspectRatio={ribbon.fit} aria-hidden="true">
            <defs>
              <path id={`ribbon-${ribbon.id}`} d={ribbon.path} />
            </defs>
            <use href={`#ribbon-${ribbon.id}`} />
            <text dy="9">
              <textPath href={`#ribbon-${ribbon.id}`}>{ribbonText(settings.brand.subtitle || title)}</textPath>
            </text>
          </svg>
        ))}
      <div class="attract-copy">
        {welcome.label && <span class="pill">{welcome.label}</span>}
        <h1 class="display">{title}</h1>
        {settings.brand.subtitle && <p class="lead">{settings.brand.subtitle}</p>}
        {state === 'unconfigured' ? (
          <p class="banner err">Aplikasi ini belum disambungkan ke Supabase. Isi alamat dan kuncinya di Vercel, lalu deploy ulang.</p>
        ) : state === 'unpaired' ? (
          <p class="banner">
            Tablet ini belum disambungkan ke dashboard, jadi belum bisa dipakai tamu. Petugas: ketuk ⚙ di pojok kanan
            bawah → <b>Sambungan</b>.
          </p>
        ) : state === 'expired' || state === 'suspended' ? (
          <p class="banner">
            Booth ini sedang tidak menerima tamu. Petugas:{' '}
            {state === 'suspended'
              ? 'franchise ini sedang dihentikan; hubungi pemilik platform,'
              : props.ownPackage
                ? 'paket langganan booth ini belum aktif atau sudah berakhir; aktifkan dari dashboard (menu Booth Saya),'
                : 'langganan aplikasi sudah berakhir; hubungi pemilik platform,'}{' '}
            lalu ketuk ⚙ → <b>Sambungan</b> → Sinkronkan sekarang.
          </p>
        ) : state === 'ready' ? (
          <>
            <button class="btn primary huge glow" onClick={props.onStart}>
              {welcome.button}
            </button>
            <p class="note">
              {Math.min(...prices) > 0 ? `Mulai ${formatRupiah(Math.min(...prices))} per sesi` : 'Gratis — langsung foto!'}
              {' · '}pilih frame, foto, edit, cetak
            </p>
          </>
        ) : (
          <p class="banner">Belum ada harga yang aktif. Atur harga di dashboard pemilik (menu Pengaturan).</p>
        )}
      </div>

      {welcome.prints && (
        <div class="attract-art" aria-hidden="true">
          {showcase.map((frame, i) => (
            <div key={frame.id} class={`strip strip-${i}`}>
              {previews[frame.id] ? <img src={previews[frame.id]} alt="" /> : <div class="strip-loading" />}
            </div>
          ))}
        </div>
      )}

      <div class="corner">
        <span>
          <i class={`dot ${props.printerDot}`} /> printer
        </span>
        <button class="gear" onClick={props.onAdmin} aria-label="Pengaturan petugas">
          ⚙
        </button>
      </div>
    </div>
  );
}
