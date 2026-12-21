import { useEffect, useState } from 'preact/hooks';
import { DEMO_CAMERA_ID, listCameras } from '../lib/camera';
import { useSettings } from '../lib/settings';
import { edit } from './actions';
import { CameraZoom } from './CameraZoom';
import { Check, NumberField, Segmented } from './fields';
import { CardFlow } from '../ui/CardFlow';

/** What the browser says about this page and the camera, kept current while the tab is open. */
function useCameraPermission(): PermissionState | null {
  const [state, setState] = useState<PermissionState | null>(null);
  useEffect(() => {
    let status: PermissionStatus | undefined;
    let gone = false;
    const read = () => status && setState(status.state);
    navigator.permissions
      ?.query({ name: 'camera' as PermissionName })
      .then((result) => {
        if (gone) return;
        status = result;
        read();
        status.addEventListener('change', read);
      })
      // A browser that cannot tell is left without a label, rather than with a guess.
      .catch(() => undefined);
    return () => {
      gone = true;
      status?.removeEventListener('change', read);
    };
  }, []);
  return state;
}

/** How a session runs on this tablet: camera, countdown, sound. The receipt has its own tab. */
export function SessionTab() {
  const { session } = useSettings();
  const [cameras, setCameras] = useState<{ id: string; label: string }[]>([]);
  const permission = useCameraPermission();

  useEffect(() => {
    listCameras().then(setCameras).catch(() => undefined);
  }, []);

  return (
    <CardFlow>
      <section class="panel">
        <h2>Sesi foto</h2>
        <Segmented
          label="Hitung mundur sebelum tiap foto"
          value={session.countdownSec}
          options={[3, 5, 8, 10].map((value) => ({ value, label: `${value} detik` }))}
          onChange={(v) => edit((s) => void (s.session.countdownSec = v))}
        />
        <Check
          row
          label="Tamu boleh memilih gaya foto"
          hint="Di langkah edit tamu bisa memilih Normal, Cerah, Kontras, Komik, Sketsa, atau Garis."
          checked={session.guestStyles}
          onChange={(v) => edit((s) => void (s.session.guestStyles = v))}
        />
        <Check row label="Suara hitung mundur & jepretan" checked={session.sound} onChange={(v) => edit((s) => void (s.session.sound = v))} />
        <NumberField
          divide
          label="Layar kembali ke awal setelah"
          unit="detik"
          hint="Dihitung sejak layar terakhir disentuh. Di langkah edit, struk langsung dicetak supaya sesi yang sudah dibayar tidak hilang."
          value={session.idleSec}
          min={20}
          max={900}
          onChange={(v) => edit((s) => void (s.session.idleSec = v))}
        />
      </section>

      <section class="panel">
        <h2>Kamera</h2>
        <label class="field">
          <span>Kamera yang dipakai</span>
          <select value={session.cameraId} onChange={(event) => edit((s) => void (s.session.cameraId = event.currentTarget.value))}>
            <option value="">Kamera depan (otomatis)</option>
            {cameras.map((camera) => (
              <option key={camera.id} value={camera.id}>
                {camera.label}
              </option>
            ))}
            <option value={DEMO_CAMERA_ID}>Kamera demo (gambar uji, tanpa kamera)</option>
          </select>
          <small class="hint">Nama kamera baru muncul setelah izin kamera diberikan (jalankan satu sesi foto dulu).</small>
        </label>
        <Check
          row
          label="Layar seperti cermin"
          hint="Tampilan kamera dibalik seperti kamera selfie."
          checked={session.mirrorPreview}
          onChange={(v) => edit((s) => void (s.session.mirrorPreview = v))}
        />
        <Check
          row
          label="Cetak foto terbalik seperti cermin"
          hint="Biasanya dimatikan, supaya tulisan di baju tetap terbaca."
          checked={session.mirrorPhoto}
          onChange={(v) => edit((s) => void (s.session.mirrorPhoto = v))}
        />
        {permission === 'granted' && <span class="tag big ok">Akses kamera aktif</span>}
        {permission === 'denied' && <span class="tag big err">Akses kamera ditolak</span>}
        {permission === 'prompt' && <span class="tag big">Izin kamera belum diberikan</span>}
      </section>

      <CameraZoom />
    </CardFlow>
  );
}
