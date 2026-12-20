import { useEffect, useState } from 'preact/hooks';
import { lastHeardStore, pairingStore } from '../lib/cloud/device';
import { offlineTooLong } from '../lib/cloud/shared';
import { transportSupported } from '../lib/printer/transports';
import { DEFAULT_PIN, useSettings } from '../lib/settings';
import { useStore } from '../lib/store';

/** What must be put right before guests arrive, above whichever tab is open. Nothing at all on a booth that is ready. */
export function Readiness() {
  const settings = useSettings();
  const paired = useStore(pairingStore) !== null;
  const heard = useStore(lastHeardStore);
  const [camera, setCamera] = useState<PermissionState | null>(null);

  useEffect(() => {
    navigator.permissions
      ?.query({ name: 'camera' as PermissionName })
      .then((status) => setCamera(status.state))
      .catch(() => undefined);
  }, []);

  const problems: string[] = [];
  if (!paired) problems.push('Tablet ini belum disambungkan ke dashboard, jadi tamu belum bisa memulai sesi. Sambungkan di tab Sambungan.');
  else if (offlineTooLong(heard, settings.platform.offlineHours, Date.now())) {
    problems.push(`Tablet ini sudah lebih dari ${settings.platform.offlineHours} jam tidak tersambung ke dashboard, jadi berhenti menerima tamu. Sambungkan ke internet, lalu tekan Sinkronkan sekarang di tab Sambungan.`);
  }
  if (camera === 'denied') {
    problems.push('Izin kamera ditolak. Ketuk ikon gembok/pengaturan di bilah alamat Chrome → Izin → Kamera → Izinkan.');
  }
  if (!window.isSecureContext) {
    problems.push('Halaman ini tidak dibuka lewat HTTPS, sehingga kamera dan printer tidak akan berfungsi.');
  }
  if (!transportSupported(settings.printer.transport)) {
    problems.push('Browser ini tidak mendukung koneksi printer yang dipilih. Gunakan Google Chrome di Android atau komputer.');
  }
  if (settings.admin.pin === DEFAULT_PIN) {
    problems.push(`PIN petugas masih bawaan (${DEFAULT_PIN}). Ganti di tab Sistem sebelum booth dipakai umum.`);
  }
  if (paired && settings.packages.every((p) => !p.active)) problems.push('Belum ada harga yang aktif. Atur di dashboard pemilik (menu Pengaturan).');
  if (problems.length === 0) return null;

  return (
    <div class="admin-alerts" role="status">
      {problems.map((problem) => (
        <p class="banner err" key={problem}>
          {problem}
        </p>
      ))}
    </div>
  );
}
