import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { lastHeardStore, pairingStore, subscriptionStore, syncState } from '../lib/cloud/device';
import { boothTitle, cloudConfigured, offlineTooLong, ribbonText, subscriptionState } from '../lib/cloud/shared';
import { usePrinter } from '../lib/printer/manager';
import { activeFrames } from '../lib/receipt/frames';
import { useFramePreviews } from '../lib/receipt/previews';
import { formatRupiah, useSettings, type Settings } from '../lib/settings';
import { useStore } from '../lib/store';
import { coverBox, shownBox, startFontSize, startOf, touchBox, useWelcomeMedia, veilColor, type Box, type StartArea } from '../lib/welcome';
import { StartEditor } from './StartEditor';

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
export type AttractState = 'unconfigured' | 'unpaired' | 'expired' | 'suspended' | 'offline' | 'no-prices' | 'ready';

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
  // So does the time a tablet may stay out of the dashboard's reach.
  const heard = useStore(lastHeardStore);
  const revoked = useStore(syncState).revoked;
  const offlineHours = settings.platform.offlineHours;
  const silentAt = pairing && heard !== null && offlineHours > 0 ? heard + offlineHours * 3_600_000 : 0;
  useEffect(() => {
    const timers = [endsAt, silentAt]
      .map((at) => at - Date.now())
      .filter((wait) => wait > 0 && wait <= 24 * 3_600_000)
      .map((wait) => setTimeout(() => lookAgain((n) => n + 1), wait + 1000));
    return () => timers.forEach(clearTimeout);
  }, [endsAt, silentAt]);
  const hasPrices = settings.packages.some((p) => p.active);
  const state: AttractState = !cloudConfigured
    ? 'unconfigured'
    : pairing === null
      ? 'unpaired'
      : subscription === 'expired' || subscription === 'suspended'
        ? subscription
        : offlineTooLong(heard, offlineHours, Date.now())
          ? 'offline'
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
      takenOver={revoked}
      offlineHours={offlineHours}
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
  /** The server just told this tablet its pairing is gone: the booth was paired on another device, or let go of in the dashboard. */
  takenOver?: boolean;
  /** The platform's offline limit, for the words of a booth stopped by it. */
  offlineHours?: number;
  printerDot: '' | 'on' | 'busy';
  onStart: () => void;
  onAdmin: () => void;
  /** The dashboard's preview: nothing is kept in this browser. */
  preview?: boolean;
  /** In the preview: the start area of a design of the franchise's own was dragged or resized. */
  onMoveStart?: (area: StartArea) => void;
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
  // A design of the franchise's own: its picture or video is the whole screen, and the booth adds nothing but the start
  // button (unseen over the one drawn in the design, or drawn by the booth). Without the file on the screen (still on its way, or lost) the template stands in, so a
  // guest can always start; it waits a moment first, so that it does not flash up before the design every time the
  // welcome screen comes back.
  const wantsCustom = welcome.layout === 'custom' && withFile;
  const custom = wantsCustom && media !== '';
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!wantsCustom) return;
    setWaited(false);
    const timer = setTimeout(() => setWaited(true), 2000);
    return () => clearTimeout(timer);
  }, [wantsCustom, welcome.media]);
  // The booth's own words and button: not over a design of the franchise's own, nor in the moment before it shows.
  const template = !custom && !(wantsCustom && !waited);
  // The start button is tied to the picture, which is cut off differently on every shape of screen: where it lies is
  // worked out from the size of both.
  const root = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => setScreen({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [natural, setNatural] = useState<{ of: string; width: number; height: number } | null>(null);
  const sized = (width: number, height: number) => {
    if (width > 0 && height > 0) setNatural({ of: media, width, height });
  };
  const cover = custom && screen && natural?.of === media ? coverBox(screen, natural) : null;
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
    welcome.prints && !custom ? '' : 'no-prints',
    welcome.background === 'theme' ? '' : 'own-background',
    custom ? 'custom' : '',
  ];

  // Why the booth takes no guest right now, in words for staff; nothing while it is open.
  const notice =
    state === 'unconfigured' ? (
      <p class="banner err">Aplikasi ini belum disambungkan ke Supabase. Isi alamat dan kuncinya di Vercel, lalu deploy ulang.</p>
    ) : state === 'unpaired' ? (
      <p class="banner">
        {props.takenOver
          ? 'Tablet ini tidak lagi tersambung: booth-nya dipasang di perangkat lain atau dilepas dari dashboard. Satu booth hanya aktif di satu perangkat.'
          : 'Tablet ini belum disambungkan ke dashboard, jadi belum bisa dipakai tamu.'}{' '}
        Petugas: ketuk ⚙ di pojok kanan bawah → <b>Sambungan</b>.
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
    ) : state === 'offline' ? (
      <p class="banner">
        Booth ini sedang tidak menerima tamu: sudah lebih dari {props.offlineHours ?? 0} jam tidak tersambung ke dashboard. Petugas: sambungkan
        tablet ke internet, lalu ketuk ⚙ → <b>Sambungan</b> → Sinkronkan sekarang.
      </p>
    ) : state === 'no-prices' ? (
      <p class="banner">Belum ada harga yang aktif. Atur harga di dashboard pemilik (menu Pengaturan).</p>
    ) : null;

  return (
    <div class={classes.filter(Boolean).join(' ')} style={welcome.background === 'color' ? { background: welcome.color } : undefined} ref={root}>
      {media && welcome.background === 'image' && (
        <img
          class="attract-media"
          src={media}
          alt=""
          aria-hidden="true"
          onLoad={(event) => sized(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)}
          onError={() => setBroken(media)}
        />
      )}
      {media && welcome.background === 'video' && (
        <video
          class="attract-media"
          src={media}
          autoplay
          muted
          loop
          playsinline
          aria-hidden="true"
          ref={playMuted}
          onLoadedMetadata={(event) => sized(event.currentTarget.videoWidth, event.currentTarget.videoHeight)}
          onError={() => setBroken(media)}
        />
      )}
      {veil && media && !custom && <div class="attract-veil" style={{ background: veil }} aria-hidden="true" />}
      {template &&
        welcome.ribbon &&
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
      {custom &&
        state === 'ready' &&
        cover &&
        screen &&
        (props.preview ? (
          <StartEditor
            area={startOf(welcome)}
            cover={cover}
            screen={screen}
            onChange={props.onMoveStart}
            face={welcome.startShown ? { text: welcome.button, color: welcome.startColor, ink: welcome.startInk } : undefined}
          />
        ) : welcome.startShown ? (
          <StartButton welcome={welcome} box={shownBox(startOf(welcome), cover, screen)} onStart={props.onStart} />
        ) : (
          <button class="attract-hot" style={pixels(touchBox(startOf(welcome), cover, screen))} onClick={props.onStart} aria-label={welcome.button} />
        ))}
      {custom && notice && <div class="attract-copy">{notice}</div>}
      {template && (
        <div class="attract-copy">
          {welcome.label && <span class="pill">{welcome.label}</span>}
          <h1 class="display">{title}</h1>
          {settings.brand.subtitle && <p class="lead">{settings.brand.subtitle}</p>}
          {notice ?? (
            <>
              <button class="btn primary huge glow" onClick={props.onStart}>
                {welcome.button}
              </button>
              <p class="note">
                {Math.min(...prices) > 0 ? `Mulai ${formatRupiah(Math.min(...prices))} per sesi` : 'Gratis — langsung foto!'}
                {' · '}pilih frame, foto, edit, cetak
              </p>
            </>
          )}
        </div>
      )}

      {template && welcome.prints && (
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

/** The start button the booth draws on a design that has none: the franchise's words in its colours, filling its area. */
function StartButton({ welcome, box, onStart }: { welcome: Settings['welcome']; box: Box; onStart: () => void }) {
  return (
    <button class="attract-hot drawn" style={pixels(box)} onClick={onStart}>
      <b class="face" style={{ background: welcome.startColor, color: welcome.startInk, fontSize: `${startFontSize(box, welcome.button)}px` }}>
        {welcome.button}
      </b>
    </button>
  );
}

/** A rectangle on the screen as the style that puts an element there. */
function pixels(box: Box): Record<string, string> {
  return { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` };
}
