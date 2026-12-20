import { useState } from 'preact/hooks';
import { download, isFullscreen, toggleFullscreen } from '../lib/kiosk';
import { logStore } from '../lib/log';
import { DEFAULT_SETTINGS, settingsStore, useSettings } from '../lib/settings';
import { toast } from '../ui/components';
import { ArchiveIcon, ExpandIcon, InfoIcon, LockIcon, ResetIcon } from '../ui/icons';
import { edit } from './actions';
import { ConfirmDialog } from './ConfirmDialog';
import { CardFlow } from '../ui/CardFlow';

/** Staff PIN, full-screen mode and backup of the configuration. */
export function SystemTab() {
  const { admin, platform } = useSettings();
  const [newPin, setNewPin] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  // The PIN stays hidden from anyone looking over the operator's shoulder until asked for.
  const [showPin, setShowPin] = useState(false);
  const [, rerender] = useState(0);

  const savePin = () => {
    if (!/^\d{4,8}$/.test(newPin)) {
      toast('PIN harus 4 sampai 8 angka.');
      return;
    }
    edit((s) => void (s.admin.pin = newPin), false);
    setNewPin('');
    toast('PIN petugas diganti.');
  };

  const backup = () => {
    download('pengaturan-booth.json', new Blob([JSON.stringify(settingsStore.get(), null, 2)], { type: 'application/json' }));
  };

  const restore = async (file: File) => {
    try {
      settingsStore.replace(JSON.parse(await file.text()));
      toast('Pengaturan dipulihkan.');
    } catch {
      toast('Berkas itu bukan cadangan pengaturan yang valid.');
    }
  };

  return (
    <>
      {/* In this order the columns come out as: the PIN, the version with the backup under it, full screen with the reset under it. */}
      <CardFlow>
        <section class="panel tight">
          <div class="card-title">
            <span class="icon-box">
              <LockIcon />
            </span>
            <h2>PIN petugas</h2>
          </div>
          <p class="muted">PIN dipakai untuk masuk ke pengaturan ini dan untuk mengonfirmasi pembayaran.</p>
          <div class="pin-now">
            <div>
              <small>PIN sekarang</small>
              <div class="pin-value">{showPin ? admin.pin : '•'.repeat(admin.pin.length)}</div>
            </div>
            <button class="btn small" aria-pressed={showPin} onClick={() => setShowPin(!showPin)}>
              {showPin ? 'Sembunyikan' : 'Lihat'}
            </button>
          </div>
          <label class="field">
            <span>PIN baru (4–8 angka)</span>
            <input
              type="text"
              class="mono"
              inputMode="numeric"
              autocomplete="off"
              maxLength={8}
              value={newPin}
              onInput={(event) => setNewPin(event.currentTarget.value.replace(/\D/g, ''))}
            />
          </label>
          <button class="btn primary block" disabled={newPin.length < 4} onClick={savePin}>
            Simpan PIN
          </button>
        </section>

        <section class="panel tight">
          <div class="card-title">
            <span class="icon-box">
              <InfoIcon />
            </span>
            <h2>Versi aplikasi</h2>
          </div>
          <div class="row">
            <b>{platform.name}</b>
            <span class="tag plain blue mono">{__BUILT_AT__}</span>
          </div>
          <p class="muted">
            Versi baru dipasang sendiri saat booth menganggur di layar sambutan. Tanggal di atas berubah setelah tablet memakai
            versi terbaru.
          </p>
        </section>

        <section class="panel tight">
          <div class="card-title">
            <span class="icon-box">
              <ExpandIcon />
            </span>
            <h2>Layar penuh</h2>
          </div>
          <p class="muted">
            Untuk booth umum, kunci juga tablet di aplikasi ini lewat fitur Android “Sematkan aplikasi” (Pengaturan →
            Keamanan), supaya tamu tidak bisa keluar ke aplikasi lain.
          </p>
          <button
            class="btn block"
            onClick={async () => {
              await toggleFullscreen().catch(() => toast('Browser menolak mode layar penuh.'));
              rerender((n) => n + 1);
            }}
          >
            {isFullscreen() ? 'Keluar dari layar penuh' : 'Masuk layar penuh'}
          </button>
        </section>

        <section class="panel tight">
          <div class="card-title">
            <span class="icon-box">
              <ArchiveIcon />
            </span>
            <h2>Cadangan pengaturan</h2>
          </div>
          <p class="muted">
            Simpan pengaturan tablet ini (printer, kamera, sesi) ke sebuah berkas, atau pulihkan dari berkas itu — misalnya untuk
            menyalin setelan printer ke tablet lain dengan printer yang sama. Harga, teks struk dan frame tetap mengikuti dashboard.
          </p>
          <div class="btn-row even">
            <button class="btn" onClick={backup}>
              Unduh cadangan
            </button>
            <label class="btn">
              Pulihkan dari berkas
              <input
                type="file"
                accept="application/json,.json"
                hidden
                onChange={(event) => {
                  const input = event.currentTarget;
                  const file = input.files?.[0];
                  input.value = '';
                  if (file) void restore(file);
                }}
              />
            </label>
          </div>
        </section>

        <section class="panel tight danger-zone">
          <div class="card-title">
            <span class="icon-box">
              <ResetIcon size={20} />
            </span>
            <h2>Mulai dari awal</h2>
          </div>
          <p class="muted">
            Mengembalikan pengaturan tablet ini ke bawaan dan mengosongkan catatan penjualan di tablet ini. Transaksi yang sudah
            terkirim ke dashboard, sambungan ke dashboard, dan foto tersimpan tidak ikut dihapus.
          </p>
          <button class="btn danger-outline block" onClick={() => setConfirmReset(true)}>
            Kembalikan ke pengaturan bawaan
          </button>
        </section>
      </CardFlow>

      {confirmReset && (
        <ConfirmDialog
          message="Kembalikan pengaturan tablet ini ke bawaan dan kosongkan catatan penjualan di tablet ini? Transaksi yang sudah terkirim ke dashboard, sambungan ke dashboard, dan foto tersimpan tidak ikut dihapus."
          confirm="Ya, kembalikan ke bawaan"
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => {
            setConfirmReset(false);
            settingsStore.replace(DEFAULT_SETTINGS);
            logStore.set([]);
            toast('Pengaturan dikembalikan ke bawaan.');
          }}
        />
      )}
    </>
  );
}
