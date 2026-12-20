import { useEffect, useState } from 'preact/hooks';
import { SHARE_DAYS, shareUrl } from '../lib/cloud/shared';
import { clearSessions, deleteSession, listSessions, type SessionRecord } from '../lib/db';
import { download } from '../lib/kiosk';
import { PAY_METHOD_LABEL } from '../lib/log';
import { composeReceipt, formatDateTime, loadImage, loadReceiptFonts, receiptToBits, sessionCode, type ComposedReceipt } from '../lib/receipt/compose';
import { frameById } from '../lib/receipt/frames';
import { settingsStore, useSettings } from '../lib/settings';
import { toast } from '../ui/components';
import { CameraIcon, DownloadIcon, TrashIcon } from '../ui/icons';
import { shareExpiry, ShareQrDialog } from '../ui/ShareQr';
import { edit, printWithFeedback } from './actions';
import { ConfirmDialog } from './ConfirmDialog';
import { Check, NumberField } from './fields';
import { CardFlow } from '../ui/CardFlow';

/** Rebuilds a past session's receipt from its saved photos, with today's text and print settings. */
async function recompose(record: SessionRecord): Promise<ComposedReceipt> {
  const settings = settingsStore.get();
  await loadReceiptFonts();
  const photos = await Promise.all(record.photos.map((blob) => createImageBitmap(blob)));
  const logo = settings.receipt.logo ? await loadImage(settings.receipt.logo).catch(() => null) : null;
  return composeReceipt({
    width: settings.printer.dots,
    frame: frameById(record.frameId),
    photos,
    crops: record.crops?.map((crop) => crop ?? undefined),
    texts: settings.receipt,
    quote: record.quote,
    when: new Date(record.createdAt),
    sessionNo: record.no,
    logo,
    // A reprint carries the download QR code too, as long as the files are still there.
    share:
      record.shareCode && settings.share.printQr && shareExpiry(record.createdAt).getTime() > Date.now()
        ? { url: shareUrl(record.shareCode), days: SHARE_DAYS }
        : undefined,
    platformLine: settings.platform.receiptLine,
  });
}

function Thumb({ blob }: { blob: Blob | undefined }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!blob) return;
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);
  // A session kept without its photos still gets its square, so the rows line up.
  return <span class="session-thumb">{url ? <img src={url} alt="" /> : <CameraIcon size={22} />}</span>;
}

const sessionNo = (record: SessionRecord) => `No. ${String(record.no).padStart(3, '0')}`;

/** Past sessions kept on this device, for reprinting or handing a guest their file. */
export function HistoryTab() {
  const { storage } = useSettings();
  const [sessions, setSessions] = useState<SessionRecord[] | null>(null);
  const [busy, setBusy] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<SessionRecord | null>(null);
  const [qrFor, setQrFor] = useState<SessionRecord | null>(null);

  const refresh = () =>
    listSessions()
      .then(setSessions)
      .catch(() => setSessions([]));
  useEffect(() => void refresh(), []);

  const reprint = async (record: SessionRecord) => {
    setBusy(record.id);
    try {
      const composed = await recompose(record);
      if (await printWithFeedback(receiptToBits(composed, settingsStore.get().printer.raster, record.style ?? 'normal'))) toast('Cetak ulang terkirim.');
    } catch {
      toast('Foto sesi ini tidak bisa dibuka.');
    }
    setBusy('');
  };

  const save = async (record: SessionRecord) => {
    setBusy(record.id);
    try {
      const composed = await recompose(record);
      const blob = await new Promise<Blob | null>((resolve) => composed.canvas.toBlob(resolve, 'image/png'));
      if (blob) download(`struk-${sessionCode(new Date(record.createdAt), record.no)}.png`, blob);
    } catch {
      toast('Foto sesi ini tidak bisa dibuka.');
    }
    setBusy('');
  };

  return (
    <>
      <CardFlow>
        <div class="side-split">
          <section class="panel tight">
            <h2>Penyimpanan foto</h2>
            <Check
              label="Simpan foto sesi di perangkat ini"
              hint="Diperlukan untuk cetak ulang. Foto tidak dikirim ke mana pun — hanya tersimpan di tablet ini."
              checked={storage.keepPhotos}
              onChange={(v) => edit((s) => void (s.storage.keepPhotos = v))}
            />
            <NumberField
              label="Jumlah sesi terakhir yang disimpan"
              hint="Sesi yang lebih lama dihapus otomatis."
              value={storage.maxSessions}
              min={5}
              max={1000}
              onChange={(v) => edit((s) => void (s.storage.maxSessions = v))}
            />
            <button class="btn danger block" disabled={!sessions?.length} onClick={() => setConfirmClear(true)}>
              Hapus semua foto tersimpan
            </button>
          </section>

          <section class="panel session-list">
            <div class="card-head session-head">
              <h2>Sesi tersimpan</h2>
              {sessions && <span class="tag plain">{sessions.length}</span>}
            </div>
            {sessions === null && <p class="empty">Memuat…</p>}
            {sessions?.length === 0 && <p class="empty">Belum ada sesi tersimpan.</p>}
            {sessions?.map((record) => (
              <div class="session" key={record.id}>
                <Thumb blob={record.photos[0]} />
                <div class="session-main">
                  <div class="session-title">
                    <span>{sessionNo(record)}</span> · {record.packageName}
                  </div>
                  <div class="session-meta">
                    {formatDateTime(new Date(record.createdAt))} · {record.photos.length} foto
                    <span class={`pay-tag ${record.method}`}>{PAY_METHOD_LABEL[record.method] ?? record.method}</span>
                  </div>
                </div>
                <div class="session-actions">
                  {record.shareCode && (
                    <button class="btn small" onClick={() => setQrFor(record)}>
                      QR
                    </button>
                  )}
                  <button class="btn small dark" disabled={busy !== ''} onClick={() => void reprint(record)}>
                    {busy === record.id ? '…' : 'Cetak ulang'}
                  </button>
                  <button
                    class="btn small icon"
                    disabled={busy !== ''}
                    title="Unduh gambar struk"
                    aria-label={`Unduh gambar struk sesi ${sessionNo(record)}`}
                    onClick={() => void save(record)}
                  >
                    <DownloadIcon />
                  </button>
                  <button
                    class="btn small icon danger"
                    disabled={busy !== ''}
                    title="Hapus sesi"
                    aria-label={`Hapus sesi ${sessionNo(record)}`}
                    onClick={() => setConfirmDelete(record)}
                  >
                    <TrashIcon />
                  </button>
                </div>
              </div>
            ))}
          </section>
        </div>
      </CardFlow>

      {confirmClear && (
        <ConfirmDialog
          message="Hapus semua foto sesi yang tersimpan di tablet ini? Sesi-sesi itu tidak bisa dicetak ulang lagi."
          confirm="Ya, hapus semua foto"
          onCancel={() => setConfirmClear(false)}
          onConfirm={async () => {
            setConfirmClear(false);
            await clearSessions();
            await refresh();
            toast('Semua foto sesi dihapus.');
          }}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          message={`Hapus sesi ${sessionNo(confirmDelete)}? Fotonya ikut terhapus dari tablet ini, jadi sesi itu tidak bisa dicetak ulang lagi.`}
          confirm="Ya, hapus sesi ini"
          onCancel={() => setConfirmDelete(null)}
          onConfirm={async () => {
            const { id } = confirmDelete;
            setConfirmDelete(null);
            await deleteSession(id);
            await refresh();
          }}
        />
      )}
      {qrFor?.shareCode && <ShareQrDialog code={qrFor.shareCode} sessionAt={qrFor.createdAt} onClose={() => setQrFor(null)} />}
    </>
  );
}
