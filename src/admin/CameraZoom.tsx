import { useEffect, useRef, useState } from 'preact/hooks';
import { startCamera, type CameraHandle } from '../lib/camera';
import { cameraView, isWholePicture, MAX_CAMERA_ZOOM, viewTransform } from '../lib/cameraView';
import { useSettings } from '../lib/settings';
import { edit } from './actions';
import { Slider } from './fields';

const across = (v: number) => (v === 0 ? 'tengah' : v < 0 ? `kiri ${-v}` : `kanan ${v}`);
const down = (v: number) => (v === 0 ? 'tengah' : v < 0 ? `atas ${-v}` : `bawah ${v}`);

/**
 * The camera zoom of a tablet built into a box: enlarge the picture and move it until the edge of the box's opening
 * no longer shows. The camera is opened here only on request, and shows exactly what every photo will keep.
 */
export function CameraZoom() {
  const { session } = useSettings();
  const view = cameraView(session);
  const [open, setOpen] = useState(false);
  // Across is set as the guests see it: with a mirrored preview, moving right on screen is moving left in the camera.
  const flip = session.mirrorPreview ? -1 : 1;

  return (
    <section class="panel">
      <h2>Zoom kamera</h2>
      <p class="muted">
        Untuk tablet di dalam box: kalau tepi lubang box ikut terlihat di kamera, perbesar lalu geser sampai tepinya hilang. Berlaku untuk tampilan
        kamera tamu, foto, dan boomerang.
      </p>
      {open ? <LiveCheck cameraId={session.cameraId} mirror={session.mirrorPreview} onClose={() => setOpen(false)} /> : null}
      {!open && (
        <button class="btn" onClick={() => setOpen(true)}>
          Lihat kamera
        </button>
      )}
      <Slider
        label="Zoom"
        value={view.zoom}
        min={1}
        max={MAX_CAMERA_ZOOM}
        step={0.05}
        format={(v) => `${v.toLocaleString('id-ID', { maximumFractionDigits: 2 })}×`}
        hint="Makin besar, makin sedikit yang terlihat dan foto unduhan sedikit kurang tajam. Struk tetap tajam sampai sekitar 2×."
        onChange={(v) => edit((s) => void (s.session.cameraZoom = v))}
      />
      <Slider
        label="Geser kiri–kanan"
        value={view.x * flip}
        min={-100}
        max={100}
        format={across}
        onChange={(v) => edit((s) => void (s.session.cameraX = v * flip || 0))}
      />
      <Slider
        label="Geser atas–bawah"
        value={view.y}
        min={-100}
        max={100}
        format={down}
        hint={isWholePicture(view) ? 'Geser baru berpengaruh setelah zoom lebih dari 1×.' : undefined}
        onChange={(v) => edit((s) => void (s.session.cameraY = v))}
      />
      {(view.zoom !== 1 || view.x !== 0 || view.y !== 0) && (
        <button
          class="btn small"
          onClick={() =>
            edit((s) => {
              s.session.cameraZoom = 1;
              s.session.cameraX = 0;
              s.session.cameraY = 0;
            })
          }
        >
          Kembalikan ke kamera penuh
        </button>
      )}
    </section>
  );
}

/** The live camera with the zoom applied, as a photo taken now would keep it (before it is cut to a frame's shape). */
function LiveCheck({ cameraId, mirror, onClose }: { cameraId: string; mirror: boolean; onClose: () => void }) {
  const { session } = useSettings();
  const view = cameraView(session);
  const video = useRef<HTMLVideoElement>(null);
  const [aspect, setAspect] = useState(4 / 3);
  const [error, setError] = useState('');

  useEffect(() => {
    let handle: CameraHandle | null = null;
    let gone = false;
    setError('');
    startCamera(cameraId)
      .then((opened) => {
        if (gone) return opened.stop();
        handle = opened;
        if (video.current) {
          video.current.srcObject = opened.stream;
          void video.current.play().catch(() => undefined);
        }
      })
      .catch((cause: unknown) => !gone && setError(cause instanceof Error ? cause.message : 'Kamera gagal dibuka.'));
    // The camera is let go as soon as this closes, or the tab is left.
    return () => {
      gone = true;
      handle?.stop();
    };
  }, [cameraId]);

  const sized = (element: HTMLVideoElement) => element.videoWidth && element.videoHeight && setAspect(element.videoWidth / element.videoHeight);

  return (
    <div class="camera-check">
      {error ? (
        <p class="banner err">{error}</p>
      ) : (
        <div class="camera-check-view" style={{ aspectRatio: String(aspect) }}>
          <video
            ref={video}
            class={mirror ? 'mirrored' : ''}
            style={{ transform: viewTransform(view, aspect, aspect, mirror) }}
            onLoadedMetadata={(event) => sized(event.currentTarget)}
            onResize={(event) => sized(event.currentTarget)}
            autoplay
            playsinline
            muted
          />
        </div>
      )}
      <button class="btn small" onClick={onClose}>
        Tutup kamera
      </button>
    </div>
  );
}
