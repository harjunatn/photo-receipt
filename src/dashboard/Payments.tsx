import { useState } from 'preact/hooks';
import { formatRupiah } from '../lib/settings';
import type { OwnerApi, Page, PaymentRow, PaymentStatus, StaticQrisStatus, Tx } from './api';
import type { PageProps } from './Dashboard';
import { LoadState, PageHead, Pager, dateTime, useLoad } from './ui';

const PAGE_SIZE = 50;
/** The most rows the server hands over in one answer. */
const SERVER_PAGE = 1000;

/** Dynamic: a QR made by the tablet for one session, through the payment provider. Static: the shop's own QR picture. */
export type QrisKind = 'dynamic' | 'static';

type DynamicFilter = PaymentStatus | 'all' | 'orphan';

const KINDS: { id: QrisKind | 'all'; label: string }[] = [
  { id: 'all', label: 'Semua QRIS' },
  { id: 'dynamic', label: 'QRIS dinamis' },
  { id: 'static', label: 'QRIS statis' },
];

const DYNAMIC_FILTERS: { id: DynamicFilter; label: string }[] = [
  { id: 'all', label: 'Semua status' },
  { id: 'paid', label: 'Lunas' },
  { id: 'orphan', label: 'Lunas tanpa sesi' },
  { id: 'expired', label: 'Tidak dibayar' },
  { id: 'failed', label: 'Gagal' },
  { id: 'pending', label: 'Menunggu' },
];

const STATIC_FILTERS: { id: StaticQrisStatus; label: string }[] = [
  { id: 'all', label: 'Semua status' },
  { id: 'confirmed', label: 'Dikonfirmasi PIN' },
  { id: 'unconfirmed', label: 'Tanpa PIN' },
];

/** One QRIS payment as the list shows it, whichever kind it is. */
export interface QrisLine {
  id: string;
  kind: QrisKind;
  /** When the QR was made; for static QRIS, when the session it paid for began. */
  at: string;
  device: string;
  choice: string;
  status: { label: string; tag: string };
  paidAt: string | null;
  reference: string;
  amount: number;
}

export function fromPayment(row: PaymentRow): QrisLine {
  const status =
    row.status === 'paid'
      ? row.has_session
        ? { label: 'Lunas', tag: 'ok' }
        : { label: 'Lunas tanpa sesi', tag: 'err' }
      : row.status === 'pending'
        ? { label: 'Menunggu', tag: 'warn' }
        : row.status === 'expired'
          ? { label: 'Tidak dibayar', tag: '' }
          : { label: 'Gagal', tag: '' };
  return {
    id: row.id,
    kind: 'dynamic',
    at: row.created_at,
    device: row.device_name,
    choice: row.package_name ?? '',
    status,
    paidAt: row.paid_at,
    reference: row.provider_ref ?? row.partner_ref,
    amount: row.amount,
  };
}

/** A session paid with the shop's own QR picture: staff checked the money when they gave their PIN; without it, nobody did. */
export function fromStatic(tx: Tx): QrisLine {
  const confirmed = tx.staff_confirmed !== false;
  return {
    id: tx.id,
    kind: 'static',
    at: tx.at,
    device: tx.device_name,
    choice: tx.package ?? '',
    status: confirmed ? { label: 'Dikonfirmasi PIN', tag: 'ok' } : { label: 'Tanpa PIN', tag: 'warn' },
    paidAt: confirmed ? tx.at : null,
    // No payment provider gives it a number: the session's own number finds it in Riwayat Sesi.
    reference: tx.session_no ? `Sesi ${String(tx.session_no).padStart(3, '0')}` : '—',
    amount: tx.price,
  };
}

/** The first `count` rows of a list, newest first, asked for in pieces no bigger than the server hands over. */
export async function firstRows<T>(load: (offset: number, limit: number) => Promise<Page<T>>, count: number): Promise<Page<T>> {
  const rows: T[] = [];
  let total = 0;
  while (rows.length < count) {
    const page = await load(rows.length, Math.min(SERVER_PAGE, count - rows.length));
    rows.push(...page.rows);
    total = page.total;
    if (page.rows.length === 0 || rows.length >= total) break;
  }
  return { rows, total };
}

/** One page of both kinds together, newest first. The first rows of each list hold all the first rows of the two. */
export function mergePage(dynamic: QrisLine[], fixed: QrisLine[], offset: number, limit: number): QrisLine[] {
  return [...dynamic, ...fixed].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id)).slice(offset, offset + limit);
}

async function loadLines(
  api: OwnerApi,
  kind: QrisKind | 'all',
  dynamicFilter: DynamicFilter,
  staticFilter: StaticQrisStatus,
  offset: number,
): Promise<Page<QrisLine>> {
  if (kind === 'dynamic') {
    const page = await api.listPayments(dynamicFilter, offset, PAGE_SIZE);
    return { rows: page.rows.map(fromPayment), total: page.total };
  }
  if (kind === 'static') {
    const page = await api.listStaticQris(staticFilter, offset, PAGE_SIZE);
    return { rows: page.rows.map(fromStatic), total: page.total };
  }
  const [dynamic, fixed] = await Promise.all([
    firstRows((from, limit) => api.listPayments('all', from, limit), offset + PAGE_SIZE),
    firstRows((from, limit) => api.listStaticQris('all', from, limit), offset + PAGE_SIZE),
  ]);
  return { rows: mergePage(dynamic.rows.map(fromPayment), fixed.rows.map(fromStatic), offset, PAGE_SIZE), total: dynamic.total + fixed.total };
}

/** Every QRIS payment: the QRs the tablets made, and the sessions paid with the shop's own QR picture. */
export function Payments({ api }: PageProps) {
  const [kind, setKind] = useState<QrisKind | 'all'>('all');
  const [dynamicFilter, setDynamicFilter] = useState<DynamicFilter>('all');
  const [staticFilter, setStaticFilter] = useState<StaticQrisStatus>('all');
  const [offset, setOffset] = useState(0);
  const load = useLoad(() => loadLines(api, kind, dynamicFilter, staticFilter, offset), [api, kind, dynamicFilter, staticFilter, offset]);

  const statuses = kind === 'dynamic' ? DYNAMIC_FILTERS : kind === 'static' ? STATIC_FILTERS : [];
  const status = kind === 'dynamic' ? dynamicFilter : staticFilter;
  const empty =
    kind === 'dynamic' && dynamicFilter === 'orphan'
      ? 'Tidak ada. Semua pembayaran yang lunas punya sesinya.'
      : kind === 'static' && staticFilter === 'unconfirmed'
        ? 'Tidak ada. Semua sesi QRIS statis dikonfirmasi petugas dengan PIN.'
        : kind === 'static' && staticFilter === 'all'
          ? 'Belum ada sesi yang dibayar dengan QRIS statis.'
          : 'Belum ada pembayaran untuk pilihan ini.';

  return (
    <>
      <PageHead
        title="Kasir QRIS"
        lead="Semua pembayaran QRIS. Dinamis: kode QR yang dibuat tablet untuk tiap sesi. Statis: gambar QRIS tokomu, dicek petugas. “Lunas tanpa sesi” berarti uangnya masuk tetapi sesi fotonya tidak tercatat selesai — periksa, dan kembalikan uangnya kalau perlu."
      >
        <button class="btn small" onClick={load.reload}>
          {load.loading ? 'Memuat…' : 'Muat ulang'}
        </button>
      </PageHead>

      <section class={`panel ${load.loading ? 'busy' : ''}`}>
        <h2>Riwayat QRIS</h2>
        <div class="chips tight" role="group" aria-label="Jenis QRIS">
          {KINDS.map((option) => (
            <button
              key={option.id}
              class={`chip ${kind === option.id ? 'on' : ''}`}
              aria-pressed={kind === option.id}
              onClick={() => {
                setKind(option.id);
                setOffset(0);
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
        {statuses.length > 0 && (
          <div class="chips tight" role="group" aria-label="Status">
            {statuses.map((option) => (
              <button
                key={option.id}
                class={`chip ${status === option.id ? 'on' : ''}`}
                aria-pressed={status === option.id}
                onClick={() => {
                  if (kind === 'dynamic') setDynamicFilter(option.id as DynamicFilter);
                  else setStaticFilter(option.id as StaticQrisStatus);
                  setOffset(0);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {kind === 'static' && (
          <p class="hint">
            QRIS statis tidak lewat DOKU, jadi aplikasi tidak tahu apakah uangnya benar-benar masuk: cocokkan dengan mutasi rekening atau aplikasi QRIS
            tokomu. “Tanpa PIN” berarti sesinya mulai tanpa petugas mengecek bukti bayar, karena konfirmasi petugas dimatikan di Pengaturan.
          </p>
        )}
        <LoadState load={load} />
        {load.data?.rows.length === 0 && <p class="hint">{empty}</p>}
        {load.data && load.data.rows.length > 0 && (
          <div class="table-wrap">
            <table class="table">
              <thead>
                <tr>
                  <th>Dibuat</th>
                  {kind === 'all' && <th>Jenis</th>}
                  <th>Perangkat</th>
                  <th>Pilihan</th>
                  <th>Status</th>
                  <th>Dibayar</th>
                  <th>Referensi</th>
                  <th class="num">Nominal</th>
                </tr>
              </thead>
              <tbody>
                {load.data.rows.map((line) => (
                  <tr key={`${line.kind}-${line.id}`}>
                    <td>{dateTime(line.at)}</td>
                    {kind === 'all' && <td>{line.kind === 'static' ? 'Statis' : 'Dinamis'}</td>}
                    <td>{line.device}</td>
                    <td>{line.choice}</td>
                    <td>
                      <span class={`tag ${line.status.tag}`}>{line.status.label}</span>
                    </td>
                    <td>{line.paidAt ? dateTime(line.paidAt) : '—'}</td>
                    <td class="mono">
                      <small>{line.reference}</small>
                    </td>
                    <td class="num">{formatRupiah(line.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {load.data && <Pager offset={offset} limit={PAGE_SIZE} total={load.data.total} onChange={setOffset} />}
      </section>
    </>
  );
}
