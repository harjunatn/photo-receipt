import { useEffect, useRef, useState } from 'preact/hooks';
import { grabFrame, startCamera, type CameraHandle } from '../lib/camera';
import { cameraView, viewTransform } from '../lib/cameraView';
import { pokeIdle, secondsIdle, useIdle } from '../lib/kiosk';
import type { FrameDef } from '../lib/receipt/frames';
import type { Shot } from '../lib/session';
import { useSettings } from '../lib/settings';
import { sound } from '../lib/sound';
import { sleep } from '../lib/util';
import { BOOMERANG, makeBoomerang, PHOTO_BURST, recordBurst, recordPhotoBurst, releaseBurst } from '../lib/video/boomerang';
import { Overlay, Steps } from '../ui/components';

interface Props {
  frame: FrameDef;
  /** Photos taken so far, one entry per slot of the frame. */
  shots: (Shot | null)[];
  /** The slots to photograph now: all of them for a new session, a single one for a retake. */
  targets: number[];
  /** True when the guest came back from the edit step to redo photos. */
  retake: boolean;
  /**
   * Set when this session gets a boomerang: it is recorded right after the last photo, with this
   * small line at its bottom. Retakes do not record it again.
   */
  boomerang: { caption: string } | null;
  /**
   * True when every photo (retakes too) also keeps a short burst of the camera around it, for the
   * boomerang inside the frame. Nothing on screen tells the guests: it adds no time.
   */
  bursts: boolean;
  /** `clip` is the boomerang being made, when one was recorded. */
  onDone: (shots: (Shot | null)[], clip?: Promise<Blob | null>) => void;
  onCancel: () => void;
}

type Phase = 'loading' | 'error' | 'ready' | 'shooting';
/** The boomerang after the photos: its announcement, its countdown, then the recording itself. */
type Boom = 'intro' | 'count' | 'rec';

/** Seconds the boomerang is announced before its countdown starts. */
const BOOMERANG_INTRO_MS = 1800;
/** Its countdown is short: the guests are already in front of the camera. */
const BOOMERANG_COUNT = 3;

/** The last seconds before an untouched camera starts by itself are counted down on screen. */
const WARN_SECONDS = 15;

/** Step 3: live preview and a countdown before every photo. */
export function Capture({ frame, shots: initialShots, targets, retake, boomerang, bursts, onDone, onCancel }: Props) {
  const { session } = useSettings();
  const video = useRef<HTMLVideoElement>(null);
  const unmounted = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [shots, setShots] = useState(initialShots);
  const [current, setCurrent] = useState(targets[0] ?? 0);
  const [count, setCount] = useState<number | null>(null);
  const [frozen, setFrozen] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [autoIn, setAutoIn] = useState<number | null>(null);
  const [boom, setBoom] = useState<Boom | null>(null);
  const [recorded, setRecorded] = useState(0);
  const ratio = frame.slots[current] ?? 4 / 3;
  // The tablet's camera zoom (for a booth built into a box): the guest sees, and every picture keeps, the same part.
  const view = cameraView(session);
  const [videoAspect, setVideoAspect] = useState(0);
  const withBoomerang = boomerang !== null && !retake;

  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let handle: CameraHandle | null = null;
    setPhase('loading');
    startCamera(session.cameraId)
      .then(async (opened) => {
        if (cancelled) {
          opened.stop();
          return;
        }
        handle = opened;
        const element = video.current;
        if (!element) return;
        element.srcObject = opened.stream;
        await element.play().catch(() => undefined);
        if (!cancelled) setPhase('ready');
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : 'Kamera gagal dibuka.');
        setPhase('error');
      });
    return () => {
      cancelled = true;
      handle?.stop();
    };
  }, [attempt, session.cameraId]);

  /** Takes the target photos one after another, each after its own countdown. */
  const shoot = async () => {
    setPhase('shooting');
    const result = shots.slice();
    // Photos taken again: their bursts are freed once the new ones are handed over.
    const replaced: Shot[] = [];
    for (const index of targets) {
      setCurrent(index);
      let burst: Promise<ImageBitmap[] | null> | undefined;
      for (let n = session.countdownSec; n >= 1; n--) {
        setCount(n);
        sound.tick();
        pokeIdle();
        if (n === 1 && bursts && video.current) {
          // The burst starts a moment before the shutter, while the guests hold their pose.
          await sleep(1000 - PHOTO_BURST.leadMs);
          if (unmounted.current) return;
          burst = recordPhotoBurst(video.current, view);
          await sleep(PHOTO_BURST.leadMs);
        } else {
          await sleep(1000);
        }
        if (unmounted.current) return;
      }
      setCount(null);
      if (bursts && !burst && video.current) burst = recordPhotoBurst(video.current, view);

      let canvas: HTMLCanvasElement;
      try {
        canvas = grabFrame(video.current!, session.mirrorPhoto, undefined, view);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Foto gagal diambil.');
        setPhase('error');
        return;
      }
      sound.shutter();
      setFlash((n) => n + 1);
      const shot: Shot = { canvas, url: canvas.toDataURL('image/jpeg', 0.82), burst };
      const before = result[index];
      if (before) replaced.push(before);
      result[index] = shot;
      setShots(result.slice());
      // Hold the photo on screen for a moment so guests see what was taken.
      setFrozen(shot.url);
      pokeIdle();
      await sleep(1300);
      if (unmounted.current) return;
      setFrozen(null);
    }
    const made = withBoomerang ? await shootBoomerang() : undefined;
    if (unmounted.current) return;
    replaced.forEach((old) => releaseBurst(old.burst));
    onDone(result, made?.clip);
  };

  /**
   * Announces the boomerang, counts down, keeps a burst of the camera and starts making the video
   * from it, without waiting for it (wrapped, so that awaiting this does not wait for the video).
   * A failure only costs the boomerang: the photos are already taken.
   */
  const shootBoomerang = async (): Promise<{ clip: Promise<Blob | null> } | undefined> => {
    setBoom('intro');
    pokeIdle();
    await sleep(BOOMERANG_INTRO_MS);
    if (unmounted.current) return undefined;
    setBoom('count');
    for (let n = BOOMERANG_COUNT; n >= 1; n--) {
      setCount(n);
      sound.tick();
      pokeIdle();
      await sleep(1000);
      if (unmounted.current) return undefined;
    }
    setCount(null);
    setRecorded(0);
    setBoom('rec');
    try {
      const pictures = await recordBurst(video.current!, setRecorded, BOOMERANG, view);
      sound.shutter();
      return { clip: makeBoomerang(pictures, session.mirrorPhoto, boomerang?.caption ?? '').catch(() => null) };
    } catch {
      return undefined;
    } finally {
      setBoom(null);
    }
  };

  // This session is already paid for, so it must never be thrown away for lack of a touch. A guest
  // who does not press start gets their photos taken anyway; a guest who walks away from a retake
  // goes back to the photos they have (and the edit step prints them in turn).
  useIdle(
    session.idleSec,
    () => {
      // An unanswered "cancel?" question counts as no: the paid session goes on.
      setConfirmCancel(false);
      if (phase === 'ready' && !retake) void shoot();
      else if (phase === 'ready' || phase === 'error' || phase === 'loading') onCancel();
    },
    phase !== 'shooting',
  );

  useEffect(() => {
    if (phase !== 'ready' || retake) {
      setAutoIn(null);
      return;
    }
    const timer = setInterval(() => {
      const left = Math.ceil(session.idleSec - secondsIdle());
      setAutoIn(left <= WARN_SECONDS ? Math.max(0, left) : null);
    }, 500);
    return () => clearInterval(timer);
  }, [phase, retake, session.idleSec]);

  // The preview is mirrored like a selfie camera; the saved photo may not be, so flip the still to match.
  const flipStill = session.mirrorPreview !== session.mirrorPhoto;
  const one = targets.length === 1;
  // Only a photo being taken again is a retake; the single photo of a one-photo frame is a fresh start.
  const redo = retake && one;

  return (
    <div class="screen">
      <header class="bar">
        <button class="btn quiet" disabled={phase === 'shooting'} onClick={() => (retake ? onCancel() : setConfirmCancel(true))}>
          {retake ? '← Kembali' : '✕ Batal'}
        </button>
        <Steps current={2} />
        <span class="bar-end" />
      </header>

      <div class="capture">
        <div class="viewfinder-wrap">
          <div class={`viewfinder ${boom === 'rec' ? 'recording' : ''}`} style={{ '--ratio': String(ratio) }}>
            <video
              ref={video}
              class={session.mirrorPreview ? 'mirrored' : ''}
              style={{ transform: viewTransform(view, videoAspect || ratio, ratio, session.mirrorPreview) }}
              onLoadedMetadata={(event) => setVideoAspect(event.currentTarget.videoWidth / (event.currentTarget.videoHeight || 1))}
              onResize={(event) => setVideoAspect(event.currentTarget.videoWidth / (event.currentTarget.videoHeight || 1))}
              autoplay
              playsinline
              muted
            />
            {frozen && <img src={frozen} class={flipStill ? 'mirrored' : ''} alt="" />}
            <span class="pill shot-label">{boom ? 'Boomerang' : `Foto ${current + 1} dari ${frame.slots.length}`}</span>
            {boom === 'intro' && (
              <div class="boomerang-title">
                <b>Boomerang!</b>
                <span>Gerak bebas: lambaikan tangan, lompat, kibas rambut.</span>
              </div>
            )}
            {boom === 'count' && <span class="boomerang-bar">Siap-siap bergerak!</span>}
            {boom === 'rec' && (
              <span class="boomerang-bar">
                <i class="rec-dot" />
                Merekam
                <span class="progress">
                  <i style={{ width: `${Math.round(recorded * 100)}%` }} />
                </span>
              </span>
            )}
            {count !== null && (
              <div class="countdown" key={`${current}-${count}`}>
                {count}
              </div>
            )}
            {flash > 0 && <div class="flash" key={flash} />}
            {phase === 'loading' && <div class="viewfinder-note">Menyiapkan kamera…</div>}
          </div>
        </div>

        <div class="side">
          <div class="thumbs" style={{ '--count': String(shots.length) }}>
            {shots.map((shot, i) => (
              <div
                key={i}
                class={`thumb ${targets.includes(i) && phase !== 'loading' && i === current ? 'active' : ''}`}
                style={{ aspectRatio: String(frame.slots[i]) }}
              >
                {shot ? <img src={shot.url} alt={`Foto ${i + 1}`} /> : i + 1}
              </div>
            ))}
          </div>
          {phase === 'ready' && (
            <>
              <button
                class="btn primary huge glow"
                onClick={() => {
                  sound.unlock();
                  void shoot();
                }}
              >
                {redo ? `Ulangi foto ${targets[0] + 1}` : 'Mulai!'}
              </button>
              <p class="note">
                {autoIn !== null
                  ? `Kamera mulai sendiri dalam ${autoIn} detik…`
                  : one
                  ? `Hitung mundur ${session.countdownSec} detik, lalu jepret.`
                  : `Kamera memotret ${targets.length} kali. Ada hitung mundur ${session.countdownSec} detik sebelum tiap foto.`}
                {withBoomerang && ' Setelah itu ada satu boomerang: bergeraklah selama 1,5 detik.'}
              </p>
            </>
          )}
          {phase === 'shooting' && <p class="lead">{boom ? 'Bergerak bebas, jangan diam!' : 'Lihat ke kamera, senyum.'}</p>}
        </div>
      </div>

      {phase === 'error' && (
        <Overlay>
          <div class="card dialog">
            <span class="tag err">Kamera bermasalah</span>
            <p>{error}</p>
            <button class="btn primary" onClick={() => setAttempt((n) => n + 1)}>
              Coba lagi
            </button>
            <button class="link" onClick={onCancel}>
              {retake ? 'Kembali' : 'Batalkan sesi'}
            </button>
          </div>
        </Overlay>
      )}

      {confirmCancel && (
        <Overlay onClose={() => setConfirmCancel(false)}>
          <div class="card dialog">
            <h2 class="heading small">Batalkan sesi ini?</h2>
            <p class="lead">Sesi yang sudah dibayar tidak bisa dilanjutkan lagi.</p>
            <div class="row center">
              <button class="btn" onClick={() => setConfirmCancel(false)}>
                Lanjut foto
              </button>
              <button class="btn danger" onClick={onCancel}>
                Ya, batalkan
              </button>
            </div>
          </div>
        </Overlay>
      )}
    </div>
  );
}
