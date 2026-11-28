import { useEffect, useState } from 'preact/hooks';
import { appLinks, groupHandoverText } from '../lib/cloud/shared';
import { formatRupiah } from '../lib/settings';
import { toast } from '../ui/components';
import { newTempPassword, type AdminApi, type Franchise, type GroupApi, type GroupRow, type SubscriptionState } from './api';
import { HandoverDialog, type Handover } from './Handover';
import { LoadState, PageHead, Tile, ago, dateOnly, dateTime, describe, useLoad } from './ui';

export const STATE_LABEL: Record<SubscriptionState, string> = { active: 'Aktif', grace: 'Masa tenggang', expired: 'Langganan berakhir', suspended: 'Dihentikan' };
export const STATE_TAG: Record<SubscriptionState, string> = { active: 'ok', grace: 'warn', expired: 'err', suspended: 'err' };

/**
 * An admin grup's own page: the franchises picked for it and how each is doing, with the way
 * into each one's dashboard. Nothing here, or behind it, can be changed by this account.
 */
export function GroupFranchises(props: { api: GroupApi; current: Franchise | null; open: (franchise: Franchise) => void }) {
  const load = useLoad(() => props.api.listFranchises(), [props.api]);
  const rows = load.data?.franchises ?? [];
  const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);

  return (
    <>
      <PageHead
        title="Franchise Saya"
        lead="Franchise yang kamu pantau. Buka salah satunya untuk melihat dashboard-nya: semuanya bisa dilihat, tidak ada yang bisa diubah."
      >
        <button class="btn small" onClick={load.reload}>
          {load.loading ? 'Memuat…' : 'Muat ulang'}
        </button>
      </PageHead>

      <LoadState load={load} />
      {load.data && rows.length === 0 && (
        <p class="hint">Belum ada franchise yang dipilihkan untuk akun ini. Minta pemilik platform memilihkannya di menu Franchise → Admin grup.</p>
      )}

      {rows.length > 0 && (
        <div class="tiles">
          <Tile label="Franchise" value={String(rows.length)} note={`${rows.filter((row) => row.state === 'active').length} aktif`} />
          <Tile label="Tablet online" value={String(sum((row) => row.devices_online))} note={`dari ${sum((row) => row.devices)} tablet`} />
          <Tile label="Sesi 30 hari" value={sum((row) => row.sessions_30d).toLocaleString('id-ID')} note="semua franchise ini" />
          <Tile label="Omzet 30 hari" value={formatRupiah(sum((row) => row.revenue_30d))} note="QRIS dan tunai" />
        </div>
      )}

      <div class="admin-grid">
        {rows.map((row) => (
          <section class="panel" key={row.id}>
            <div class="row">
              <h2 class="grow">{row.name}</h2>
              {props.current?.id === row.id && <span class="tag">Sedang dibuka</span>}
              <span class={`tag ${STATE_TAG[row.state]}`}>{STATE_LABEL[row.state]}</span>
            </div>
            <dl class="facts">
              <div>
                <dt>Langganan sampai</dt>
                <dd>{row.paid_until ? dateOnly(row.paid_until) : 'Tanpa batas'}</dd>
              </div>
              <div>
                <dt>Tablet</dt>
                <dd>
                  {row.devices_online} online dari {row.devices}
                </dd>
              </div>
              <div>
                <dt>30 hari terakhir</dt>
                <dd>
                  {row.sessions_30d.toLocaleString('id-ID')} sesi · {formatRupiah(row.revenue_30d)}
                </dd>
              </div>
              <div>
                <dt>Terakhir aktif</dt>
                <dd>{ago(row.last_seen_at, Date.now())}</dd>
              </div>
            </dl>
            <div class="row">
              <button class="btn small primary" onClick={() => props.open({ id: row.id, name: row.name })}>
                Buka dashboard-nya
              </button>
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

/**
 * For the platform owner only: the accounts that watch a set of franchises in their place, and
 * which franchises each one watches.
 */
export function GroupAdmins({ admin, franchises }: { admin: AdminApi; franchises: Franchise[] }) {
  const load = useLoad(() => admin.listGroups(), [admin]);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [handover, setHandover] = useState<Handover | null>(null);
  // The account whose Hapus button was pressed once; a second press removes it.
  const [confirmRemove, setConfirmRemove] = useState('');

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      if (done) toast(done);
      load.reload();
    } catch (cause) {
      toast(describe(cause));
    }
    setBusy(false);
  };

  const add = (event: Event) => {
    event.preventDefault();
    const wanted = email.trim();
    if (!wanted) return;
    const password = newTempPassword();
    void run(async () => {
      await admin.addGroup(wanted, password);
      setHandover({ email: wanted, password });
      setEmail('');
    }, '');
  };

  return (
    <section class="panel">
      <h2>Admin grup</h2>
      <p class="hint">
        Akun untuk orang yang memantau beberapa franchise menggantikanmu, misalnya pengawas satu wilayah. Ia masuk di dashboard dan{' '}
        <b>hanya melihat</b> franchise yang kamu pilihkan: beranda, tablet, riwayat sesi, kasir QRIS, dompet, kode promo, frame, dan
        pengaturannya. Ia tidak bisa mengubah apa pun, tidak melihat franchise lain, dan tidak punya menu Franchise, Pencairan, atau
        Pengaturan platform.
      </p>
      <LoadState load={load} />
      {load.data?.length === 0 && <p class="hint">Belum ada admin grup.</p>}
      {load.data?.map((user) => (
        <GroupMember
          key={user.user_id}
          user={user}
          franchises={franchises}
          busy={busy}
          confirmRemove={confirmRemove === user.user_id}
          onSave={(picked) =>
            void run(
              () => admin.setGroupFranchises(user.user_id, picked),
              picked.length > 0 ? `${user.email} sekarang memantau ${picked.length} franchise.` : `${user.email} tidak lagi memantau franchise mana pun.`,
            )
          }
          onPassword={() => {
            const password = newTempPassword();
            void run(async () => {
              await admin.setGroupPassword(user.user_id, password);
              setHandover({ email: user.email, password });
            }, '');
          }}
          onRemove={() => {
            if (confirmRemove !== user.user_id) return setConfirmRemove(user.user_id);
            void run(async () => {
              await admin.removeGroup(user.user_id);
              setConfirmRemove('');
            }, `Akun ${user.email} dihapus.`);
          }}
        />
      ))}
      <form class="row" onSubmit={add}>
        <label class="field grow">
          <span>Tambah admin grup (email)</span>
          <input type="email" maxLength={200} value={email} placeholder="pengawas@contoh.id" onInput={(event) => setEmail(event.currentTarget.value)} />
        </label>
        <button class="btn small" disabled={busy || !email.trim()} style={{ alignSelf: 'flex-end' }}>
          + Tambah
        </button>
      </form>
      <p class="hint">Setelah ditambahkan, pilih franchise yang dipantaunya di daftar di atas, lalu tekan Simpan.</p>

      {handover && (
        <HandoverDialog
          handover={handover}
          who="admin grup"
          links={[{ label: 'Dashboard', url: appLinks().dashboard }]}
          text={groupHandoverText(handover, appLinks())}
          copied="Disalin: email, password, dan tautan dashboard."
          onClose={() => setHandover(null)}
        />
      )}
    </section>
  );
}

/** One admin grup: who it is, and the franchises it watches as switches that are saved together. */
function GroupMember(props: {
  user: GroupRow;
  franchises: Franchise[];
  busy: boolean;
  confirmRemove: boolean;
  onSave: (picked: string[]) => void;
  onPassword: () => void;
  onRemove: () => void;
}) {
  const { user, franchises } = props;
  const [picked, setPicked] = useState<string[]>(user.franchises);
  const saved = [...user.franchises].sort().join();

  useEffect(() => {
    setPicked(user.franchises);
  }, [saved]);

  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));
  const dirty = [...picked].sort().join() !== saved;

  return (
    <div class="group-member">
      <div class="member">
        <div>
          <b>{user.email}</b>
          <small class="hint">
            {user.last_sign_in_at ? `Terakhir masuk ${dateTime(user.last_sign_in_at)}` : 'Belum pernah masuk'}
            {user.must_change_password ? ' · masih memakai password sementara' : ''}
          </small>
        </div>
        <div class="row">
          <button class="btn small" disabled={props.busy} onClick={props.onPassword}>
            Password baru
          </button>
          <button class="btn small danger" disabled={props.busy} onClick={props.onRemove}>
            {props.confirmRemove ? 'Yakin hapus?' : 'Hapus'}
          </button>
        </div>
      </div>
      <div class="field">
        <span>
          Franchise yang dipantau ({picked.length} dari {franchises.length})
        </span>
        {franchises.length === 0 ? (
          <p class="hint">Belum ada franchise.</p>
        ) : (
          <div class="chips tight">
            {franchises.map((franchise) => (
              <button
                type="button"
                key={franchise.id}
                class={`chip ${picked.includes(franchise.id) ? 'on' : ''}`}
                aria-pressed={picked.includes(franchise.id)}
                onClick={() => toggle(franchise.id)}
              >
                {franchise.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <div class="row">
        <button class="btn small primary" disabled={props.busy || !dirty} onClick={() => props.onSave(picked)}>
          {dirty ? 'Simpan' : 'Tersimpan'}
        </button>
        {dirty && (
          <button class="link" disabled={props.busy} onClick={() => setPicked(user.franchises)}>
            Batal
          </button>
        )}
        {picked.length === 0 && !dirty && <span class="hint">Belum memantau franchise mana pun, jadi dashboard-nya kosong.</span>}
      </div>
    </div>
  );
}
