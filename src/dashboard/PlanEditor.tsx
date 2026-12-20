import './packages.css';
import { useEffect, useState } from 'preact/hooks';
import { jakartaDay } from '../lib/cloud/shared';
import { formatRupiah } from '../lib/settings';
import { toast } from '../ui/components';
import type { AdminApi } from './api';
import { offerOf, type SavedPlan } from './packages';
import { LoadState, describe, useLoad } from './ui';

/** The most packages the server keeps. */
const MOST = 12;

/** A row being edited: the numbers as typed, so an empty box stays empty while typing. */
interface Row {
  id: string;
  name: string;
  days: string;
  normal: string;
  promo: string;
  active: boolean;
}

const toRow = (plan: SavedPlan): Row => ({ id: plan.id, name: plan.name, days: String(plan.days), normal: String(plan.normal), promo: plan.promo === null ? '' : String(plan.promo), active: plan.active });
const digits = (value: string) => value.replace(/\D/g, '').slice(0, 9);

/** What is wrong with a row, or '' when it can be saved. */
function problemOf(row: Row): string {
  if (!row.name.trim()) return 'Nama paket belum diisi.';
  const days = Number(row.days);
  if (!Number.isInteger(days) || days < 1 || days > 3660) return `Masa aktif ${row.name} harus 1 sampai 3.660 hari.`;
  if (Number(row.normal) < 1000) return `Harga normal ${row.name} paling sedikit Rp1.000.`;
  if (row.promo !== '' && Number(row.promo) < 1000) return `Harga promo ${row.name} paling sedikit Rp1.000, atau kosongkan.`;
  if (row.promo !== '' && Number(row.promo) >= Number(row.normal)) return `Harga promo ${row.name} harus lebih murah daripada harga normalnya, atau kosongkan.`;
  return '';
}

const toPlan = (row: Row): SavedPlan => ({ id: row.id, name: row.name.trim(), days: Number(row.days), normal: Number(row.normal), promo: row.promo === '' ? null : Number(row.promo), active: row.active });

/** The packages booths can buy, for the platform owner to price: one list for every franchise that sells per booth. */
export function PlanEditor({ admin }: { admin: AdminApi }) {
  const load = useLoad(() => admin.getPlans(), [admin]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [promoUntil, setPromoUntil] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!load.data) return;
    setRows(load.data.plans.map(toRow));
    setPromoUntil(load.data.promo_until ?? '');
  }, [load.data]);

  if (!rows) {
    return (
      <section class="panel span">
        <h2>Paket langganan booth</h2>
        <LoadState load={load} />
      </section>
    );
  }

  const change = (id: string, patch: Partial<Row>) => setRows(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const problem = rows.map(problemOf).find((text) => text !== '') ?? '';
  const dirty = JSON.stringify({ plans: rows.map(toPlan), promo_until: promoUntil || null }) !== JSON.stringify(load.data);
  const today = jakartaDay();
  const offer = problem ? null : offerOf({ plans: rows.map(toPlan), promo_until: promoUntil || null }, today);

  const save = async () => {
    setBusy(true);
    try {
      await admin.savePlans(rows.map(toPlan), promoUntil || null);
      toast('Paket disimpan. Pesanan yang sudah dibuat tetap memakai harga saat dipesan.');
      load.reload();
    } catch (cause) {
      toast(describe(cause));
    }
    setBusy(false);
  };

  return (
    <section class="panel span">
      <div class="row">
        <h2 class="grow">Paket langganan booth</h2>
        {dirty && (
          <button
            class="btn small"
            disabled={busy}
            onClick={() => {
              setRows(load.data!.plans.map(toRow));
              setPromoUntil(load.data!.promo_until ?? '');
            }}
          >
            Batalkan perubahan
          </button>
        )}
        <button class="btn small primary" disabled={busy || !dirty || problem !== ''} onClick={() => void save()}>
          {busy ? 'Menyimpan…' : dirty ? 'Simpan paket' : 'Tersimpan'}
        </button>
      </div>
      <p class="hint">
        Yang ditawarkan saat admin franchise menekan <b>Aktifkan paket</b> di menu Booth Saya. Berlaku untuk franchise yang memakai paket per
        booth (menu <b>Franchise</b> → <b>Atur</b>). Uangnya masuk ke akun DOKU platform. Hari adalah lama masa aktifnya; harga dalam
        rupiah, dan harga promo boleh dikosongkan.
      </p>
      <div class="table-wrap">
        <table class="table plan-table">
          <thead>
            <tr>
              <th>Nama paket</th>
              <th>Hari</th>
              <th>Harga normal</th>
              <th>Harga promo</th>
              <th>Dijual</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <input type="text" aria-label="Nama paket" maxLength={24} value={row.name} onInput={(event) => change(row.id, { name: event.currentTarget.value })} />
                </td>
                <td>
                  <input type="text" inputMode="numeric" aria-label={`Masa aktif ${row.name} dalam hari`} value={row.days} onInput={(event) => change(row.id, { days: digits(event.currentTarget.value).slice(0, 4) })} />
                </td>
                <td>
                  <input type="text" inputMode="numeric" aria-label={`Harga normal ${row.name}`} value={row.normal} onInput={(event) => change(row.id, { normal: digits(event.currentTarget.value) })} />
                </td>
                <td>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label={`Harga promo ${row.name}`}
                    placeholder="tanpa promo"
                    value={row.promo}
                    onInput={(event) => change(row.id, { promo: digits(event.currentTarget.value) })}
                  />
                </td>
                <td>
                  <input type="checkbox" aria-label={`${row.name} dijual`} checked={row.active} onChange={(event) => change(row.id, { active: event.currentTarget.checked })} />
                </td>
                <td>
                  <button class="btn small danger" aria-label={`Hapus paket ${row.name}`} onClick={() => setRows(rows.filter((other) => other.id !== row.id))}>
                    Hapus
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="row">
        <button
          class="btn small"
          disabled={rows.length >= MOST}
          onClick={() => setRows([...rows, { id: `paket-${crypto.randomUUID().slice(0, 8)}`, name: '', days: '30', normal: '', promo: '', active: true }])}
        >
          + Tambah paket
        </button>
        <label class="field" style={{ flex: '1 1 260px' }}>
          <span>Harga promo berlaku sampai (termasuk tanggal ini)</span>
          <input type="date" value={promoUntil} onChange={(event) => setPromoUntil(event.currentTarget.value)} />
          <small class="hint">Sesudah tanggal itu semua paket kembali ke harga normal dengan sendirinya. Kosong berarti harga promo berlaku terus.</small>
        </label>
      </div>
      {problem ? (
        <p class="banner">{problem}</p>
      ) : (
        <p class="hint">
          Dijual hari ini:{' '}
          {offer && offer.plans.length > 0
            ? offer.plans.map((plan) => `${plan.name} ${formatRupiah(plan.price)}${plan.price < plan.normal ? ` (normal ${formatRupiah(plan.normal)})` : ''}`).join(' · ')
            : 'tidak ada paket.'}
        </p>
      )}
    </section>
  );
}
