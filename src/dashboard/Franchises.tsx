import { useEffect, useState } from 'preact/hooks';
import { addDays, appLinks, handoverText } from '../lib/cloud/shared';
import { formatRupiah } from '../lib/settings';
import { toast } from '../ui/components';
import { FIRST_PASSWORD, newTempPassword, type AdminApi, type FranchiseRow, type MemberRow } from './api';
import type { AdminPageProps } from './Dashboard';
import { GroupAdmins, STATE_LABEL, STATE_TAG } from './Groups';
import { HandoverDialog, type Handover } from './Handover';
import { addMonths, extendFrom } from './stats';
import { CardFlow } from '../ui/CardFlow';
import { costRange } from './PlatformSettings';
import { LoadState, PageHead, Tile, ago, dateOnly, dateTime, describe, useLoad } from './ui';


/** The platform owner's list of franchises: who they are, whether they have paid, and how their booths are doing. */
export function Franchises({ admin, current, open, changed }: AdminPageProps) {
  const load = useLoad(() => admin.listFranchises(), [admin]);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [firstPassword, setFirstPassword] = useState(FIRST_PASSWORD);
  const [busy, setBusy] = useState(false);
  const [handover, setHandover] = useState<Handover | null>(null);
  const rows = load.data?.franchises ?? [];
  const today = load.data?.today ?? new Date().toISOString().slice(0, 10);

  const add = async (event: Event) => {
    event.preventDefault();
    const wanted = name.trim();
    const adminEmail = email.trim();
    const password = firstPassword.trim();
    if (!wanted) return;
    if (adminEmail && password.length < 8) return toast('Password awal minimal 8 karakter.');
    setBusy(true);
    try {
      // A new franchise starts with one month, counted from today.
      const id = await admin.saveFranchise({ id: null, name: wanted, active: true, paid_until: addMonths(today, 1), note: '' });
      if (adminEmail) {
        try {
          await admin.addMember(id, adminEmail, password);
          setHandover({ email: adminEmail, password });
        } catch (cause) {
          toast(`Franchise dibuat, tetapi akun adminnya gagal: ${describe(cause)}`);
        }
      } else {
        toast('Franchise dibuat. Tambahkan akun adminnya lewat tombol Atur.');
      }
      setName('');
      setEmail('');
      setFirstPassword(FIRST_PASSWORD);
      setEditing(id);
      load.reload();
    } catch (cause) {
      toast(describe(cause));
    }
    setBusy(false);
  };

  return (
    <>
      <PageHead title="Franchise" lead="Semua franchise di platform ini: langganan, akun admin, dan keadaan booth-nya.">
        <button class="btn small" onClick={load.reload}>
          {load.loading ? 'Memuat…' : 'Muat ulang'}
        </button>
      </PageHead>

      {load.data && (
        <div class="tiles">
          <Tile
            label="Franchise berjalan"
            value={rows.filter((row) => row.state === 'active' || row.state === 'grace').length}
            note={`dari ${rows.length} franchise`}
          />
          <Tile
            label="Tablet online"
            value={rows.reduce((sum, row) => sum + row.devices_online, 0)}
            note={`dari ${rows.reduce((sum, row) => sum + row.devices, 0)} tablet`}
          />
          <Tile label="Sesi 30 hari" value={rows.reduce((sum, row) => sum + row.sessions_30d, 0).toLocaleString('id-ID')} note="semua franchise" />
          <Tile
            label="Uang diterima 30 hari"
            value={formatRupiah(rows.reduce((sum, row) => sum + row.revenue_30d, 0))}
            note="masuk ke masing-masing franchise"
          />
        </div>
      )}

      <form class="panel" onSubmit={(event) => void add(event)}>
        <h2>Tambah franchise</h2>
        <div class="filters">
          <label class="field">
            <span>Nama franchise</span>
            <input type="text" maxLength={80} value={name} placeholder="Booth Budi" onInput={(event) => setName(event.currentTarget.value)} />
          </label>
          <label class="field">
            <span>Email admin (boleh diisi nanti)</span>
            <input type="email" maxLength={200} value={email} placeholder="budi@contoh.id" onInput={(event) => setEmail(event.currentTarget.value)} />
          </label>
          <label class="field">
            <span>Password awal admin</span>
            <input
              type="text"
              class="mono"
              minLength={8}
              maxLength={72}
              autocomplete="off"
              spellcheck={false}
              value={firstPassword}
              onInput={(event) => setFirstPassword(event.currentTarget.value)}
            />
          </label>
        </div>
        <p class="hint">
          Langganan langsung berjalan satu bulan dari hari ini. Adminnya masuk dengan password awal ini lalu wajib menggantinya saat pertama
          masuk, jadi serahkan akunnya segera setelah dibuat.
        </p>
        <div class="row">
          <button class="btn small primary" disabled={busy || !name.trim()}>
            + Tambah franchise
          </button>
        </div>
      </form>

      <LoadState load={load} />
      {load.data && rows.length === 0 && <p class="hint">Belum ada franchise. Buat yang pertama di atas, misalnya untuk booth milikmu sendiri.</p>}

      <div class="admin-grid">
        {rows.map((row) => (
          <section class={`panel ${editing === row.id ? 'span' : ''}`} key={row.id}>
            <div class="row">
              <h2 class="grow">{row.name}</h2>
              {current?.id === row.id && <span class="tag">Sedang dibuka</span>}
              {row.ai_enabled && <span class="tag">AI</span>}
              {!row.receipt_line && <span class="tag">Struk tanpa merek platform</span>}
              {row.per_booth && <span class="tag">Paket per booth</span>}
              {row.wallet_enabled && <span class="tag">Titip saldo</span>}
              {row.wallet_blocked && <span class="tag warn">Titip saldo dihentikan</span>}
              <span class={`tag ${STATE_TAG[row.state]}`}>{STATE_LABEL[row.state]}</span>
            </div>
            <dl class="facts">
              <div>
                <dt>Langganan sampai</dt>
                <dd>{row.per_booth ? 'Per booth (paket tiap booth)' : row.paid_until ? dateOnly(row.paid_until) : 'Tanpa batas'}</dd>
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
              <div style={{ gridColumn: '1 / -1' }}>
                <dt>Edit foto AI</dt>
                <dd>
                  {row.ai_enabled
                    ? `${row.ai_month.toLocaleString('id-ID')} dari ${row.ai_monthly_limit.toLocaleString('id-ID')} foto bulan ini`
                    : 'Tidak aktif'}
                </dd>
              </div>
              {(row.wallet_enabled || row.wallet_available !== 0) && (
                <div style={{ gridColumn: '1 / -1' }}>
                  <dt>Dompet titip saldo</dt>
                  <dd>
                    {formatRupiah(row.wallet_available)} belum dicairkan
                    {row.wallet_enabled ? '' : row.wallet_blocked ? ' · titip saldo dihentikan' : ' · titip saldo tidak dipakai lagi'}
                  </dd>
                </div>
              )}
            </dl>
            {row.note && <p class="hint">Catatan: {row.note}</p>}
            <div class="row">
              <button class="btn small primary" onClick={() => open({ id: row.id, name: row.name })}>
                Buka dashboard-nya
              </button>
              <button class="btn small" onClick={() => setEditing(editing === row.id ? null : row.id)}>
                {editing === row.id ? 'Tutup' : `Atur · ${row.members} admin franchise`}
              </button>
            </div>
            {editing === row.id && (
              <FranchiseEditor
                admin={admin}
                row={row}
                today={today}
                graceDays={load.data?.graceDays ?? 7}
                onSaved={(next) => {
                  changed(next, row.id);
                  load.reload();
                }}
                onDeleted={() => {
                  changed(null, row.id);
                  setEditing(null);
                  load.reload();
                }}
                onHandover={setHandover}
              />
            )}
          </section>
        ))}
      </div>

      {load.data && <GroupAdmins admin={admin} franchises={rows.map((row) => ({ id: row.id, name: row.name }))} />}

      {handover && (
        <HandoverDialog
          handover={handover}
          who="admin franchise"
          links={[
            { label: 'Dashboard', url: appLinks().dashboard },
            { label: 'Aplikasi booth (di tablet)', url: appLinks().app },
          ]}
          text={handoverText(handover, appLinks())}
          copied="Disalin: email, password, dan kedua tautan."
          onClose={() => setHandover(null)}
        />
      )}
    </>
  );
}

function FranchiseEditor(props: {
  admin: AdminApi;
  row: FranchiseRow;
  today: string;
  graceDays: number;
  onSaved: (next: { id: string; name: string }) => void;
  onDeleted: () => void;
  onHandover: (handover: Handover) => void;
}) {
  const { admin, row, today } = props;
  const [name, setName] = useState(row.name);
  const [paidUntil, setPaidUntil] = useState(row.paid_until ?? '');
  const [active, setActive] = useState(row.active);
  const [note, setNote] = useState(row.note ?? '');
  // The AI version of a photo is sold per franchise: its own switch and monthly limit, saved on their own.
  const [aiOn, setAiOn] = useState(row.ai_enabled);
  const [aiLimit, setAiLimit] = useState(String(row.ai_monthly_limit));
  // The platform's own line at the bottom of this franchise's receipts: printed unless switched off here.
  const [receiptLine, setReceiptLine] = useState(row.receipt_line);
  // Packages per booth: each booth then runs on what was bought for it, not on the franchise's date.
  const [perBooth, setPerBooth] = useState(row.per_booth);
  // Titip saldo is the franchise's own choice; here the platform owner only lets it, or stops it.
  const [walletAllowed, setWalletAllowed] = useState(!row.wallet_blocked);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [confirmDelete, setConfirmDelete] = useState('');
  // The account whose Hapus button was pressed once; a second press removes it.
  const [confirmRemove, setConfirmRemove] = useState('');
  const members = useLoad(() => admin.listMembers(row.id), [admin, row.id]);

  useEffect(() => {
    setName(row.name);
    setPaidUntil(row.paid_until ?? '');
    setActive(row.active);
    setNote(row.note ?? '');
  }, [row.name, row.paid_until, row.active, row.note]);

  useEffect(() => {
    setAiOn(row.ai_enabled);
    setAiLimit(String(row.ai_monthly_limit));
  }, [row.ai_enabled, row.ai_monthly_limit]);

  useEffect(() => {
    setWalletAllowed(!row.wallet_blocked);
  }, [row.wallet_blocked]);

  useEffect(() => {
    setReceiptLine(row.receipt_line);
  }, [row.receipt_line]);

  useEffect(() => {
    setPerBooth(row.per_booth);
  }, [row.per_booth]);

  const limit = Number(aiLimit);
  const limitValid = aiLimit.trim() !== '' && Number.isInteger(limit) && limit >= 0 && limit <= 100_000;
  const aiDirty = aiOn !== row.ai_enabled || (limitValid && limit !== row.ai_monthly_limit);

  const dirty = name.trim() !== row.name || paidUntil !== (row.paid_until ?? '') || active !== row.active || note.trim() !== (row.note ?? '');

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      if (done) toast(done);
    } catch (cause) {
      toast(describe(cause));
    }
    setBusy(false);
  };

  const save = () =>
    run(async () => {
      await admin.saveFranchise({ id: row.id, name: name.trim(), active, paid_until: paidUntil || null, note: note.trim() });
      props.onSaved({ id: row.id, name: name.trim() });
    }, 'Disimpan. Tablet mengikutinya dalam satu-dua menit.');

  const saveAi = () =>
    run(async () => {
      await admin.setFranchiseAi(row.id, aiOn, limit);
      props.onSaved({ id: row.id, name: row.name });
    }, aiOn ? 'Disimpan. Tablet franchise ini mengikutinya dalam satu-dua menit.' : 'Disimpan.');

  const saveReceiptLine = () =>
    run(async () => {
      await admin.setFranchiseReceiptLine(row.id, receiptLine);
      props.onSaved({ id: row.id, name: row.name });
    }, 'Disimpan. Tablet franchise ini mengikutinya dalam satu-dua menit.');

  const savePerBooth = () =>
    run(async () => {
      await admin.setFranchisePerBooth(row.id, perBooth);
      props.onSaved({ id: row.id, name: row.name });
    }, perBooth ? 'Disimpan. Booth yang belum punya paket berhenti menerima tamu sampai paketnya dibeli.' : 'Disimpan. Booth kembali mengikuti tanggal langganan franchise.');

  const saveWallet = () =>
    run(async () => {
      await admin.allowFranchiseWallet(row.id, walletAllowed);
      props.onSaved({ id: row.id, name: row.name });
    }, walletAllowed ? 'Disimpan. Franchise ini boleh memilih titip saldo lagi.' : 'Disimpan. Titip saldo dihentikan untuk franchise ini.');

  const addMember = (event: Event) => {
    event.preventDefault();
    const wanted = email.trim();
    if (!wanted) return;
    const password = newTempPassword();
    void run(async () => {
      await admin.addMember(row.id, wanted, password);
      props.onHandover({ email: wanted, password });
      setEmail('');
      members.reload();
      props.onSaved({ id: row.id, name: row.name });
    }, '');
  };

  const resetPassword = (member: MemberRow) => {
    const password = newTempPassword();
    void run(async () => {
      await admin.setMemberPassword(member.user_id, password);
      props.onHandover({ email: member.email, password });
      members.reload();
    }, '');
  };

  const stopsOn = paidUntil ? addDays(paidUntil, props.graceDays) : '';

  // Three boxes of unequal height: packed without holes, like the settings pages.
  return (
    <CardFlow minWidth={340}>
      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Langganan</h2>
        <label class="field">
          <span>Nama franchise</span>
          <input type="text" maxLength={80} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        </label>
        <label class="field">
          <span>Berlaku sampai (termasuk tanggal ini)</span>
          <input type="date" value={paidUntil} onChange={(event) => setPaidUntil(event.currentTarget.value)} />
          <small class="hint">
            {paidUntil
              ? `Setelah tanggal itu booth masih jalan ${props.graceDays} hari (sampai ${dateOnly(stopsOn)}), lalu berhenti menerima tamu.`
              : 'Kosong berarti tanpa batas, misalnya untuk booth milikmu sendiri.'}
          </small>
        </label>
        <div class="chips tight">
          {[1, 3, 12].map((months) => (
            <button key={months} type="button" class="chip" onClick={() => setPaidUntil(extendFrom(paidUntil || null, today, months))}>
              + {months === 12 ? '1 tahun' : `${months} bulan`}
            </button>
          ))}
          <button type="button" class="chip" onClick={() => setPaidUntil('')}>
            Tanpa batas
          </button>
        </div>
        <label class="check">
          <input type="checkbox" checked={active} onChange={(event) => setActive(event.currentTarget.checked)} />
          <span>
            Franchise aktif
            <small>Matikan untuk menghentikan semua booth franchise ini, apa pun tanggal langganannya.</small>
          </span>
        </label>
        <label class="field">
          <span>Catatan (hanya kamu yang melihat)</span>
          <input type="text" maxLength={300} value={note} placeholder="Misalnya: transfer tiap tanggal 5" onInput={(event) => setNote(event.currentTarget.value)} />
        </label>
        <div class="row">
          <button class="btn small primary" disabled={busy || !dirty || !name.trim()} onClick={() => void save()}>
            {dirty ? 'Simpan' : 'Tersimpan'}
          </button>
        </div>
      </div>

      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Edit foto AI</h2>
        <p class="hint">
          Di halaman unduh, tamu franchise ini bisa meminta satu fotonya digambar ulang oleh AI, gratis 1 kali per sesi. Biayanya masuk ke API
          key Gemini milikmu, kira-kira {costRange(1)} per foto.
        </p>
        <label class="check">
          <input type="checkbox" checked={aiOn} onChange={(event) => setAiOn(event.currentTarget.checked)} />
          <span>
            Aktif untuk franchise ini
            <small>
              Saat menyala, tablet franchise ini ikut mengirim foto tanpa frame, dan tab Versi AI muncul di halaman unduh untuk sesi-sesi
              sesudahnya. Admin franchise tidak bisa mengubahnya.
            </small>
          </span>
        </label>
        <label class="field">
          <span>Batas per bulan (foto)</span>
          <input type="number" inputMode="numeric" min={0} max={100000} value={aiLimit} onInput={(event) => setAiLimit(event.currentTarget.value)} />
          <small class="hint">
            {limitValid
              ? `Bulan ini terpakai ${row.ai_month.toLocaleString('id-ID')}. Setelah ${limit.toLocaleString('id-ID')} foto dalam satu bulan kalender, tamu franchise ini tidak bisa membuat versi AI lagi sampai bulan berikutnya; biaya terbesarnya kira-kira ${costRange(limit)} sebulan.`
              : 'Isi dengan angka bulat dari 0 sampai 100.000.'}
          </small>
        </label>
        <div class="row">
          <button class="btn small primary" disabled={busy || !aiDirty || !limitValid} onClick={() => void saveAi()}>
            {aiDirty ? 'Simpan' : 'Tersimpan'}
          </button>
        </div>
      </div>

      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Paket per booth</h2>
        <p class="hint">
          Tiap booth berjalan dengan paketnya sendiri (harian sampai tahunan), yang dibeli admin franchise dari menu <b>Booth Saya</b>{' '}
          dan dibayar QRIS ke akun DOKU platform. Paket dan harganya diatur di <b>Pengaturan platform</b>.
        </p>
        <label class="check">
          <input type="checkbox" checked={perBooth} onChange={(event) => setPerBooth(event.currentTarget.checked)} />
          <span>
            Franchise ini memakai paket per booth
            <small>
              Selama menyala, tanggal langganan franchise di atas tidak dipakai. Booth tanpa paket yang masih berlaku berhenti menerima
              tamu, tanpa masa tenggang; paket yang sudah dibeli tetap tersimpan kalau ini dimatikan lagi.
            </small>
          </span>
        </label>
        {perBooth && !row.per_booth && (
          <p class="banner">
            Begitu disimpan, semua booth franchise ini berhenti menerima tamu sampai paketnya dibeli. Beri tahu adminnya lebih dulu.
          </p>
        )}
        <div class="row">
          <button class="btn small primary" disabled={busy || perBooth === row.per_booth} onClick={() => void savePerBooth()}>
            {perBooth === row.per_booth ? 'Tersimpan' : 'Simpan'}
          </button>
        </div>
      </div>

      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Merek platform di struk</h2>
        <p class="hint">
          Baris paling bawah struk berisi merek platform (diatur di <b>Pengaturan platform</b> → <b>Merek platform</b>). Matikan untuk
          franchise yang memakai mereknya sendiri.
        </p>
        <label class="check">
          <input type="checkbox" checked={receiptLine} onChange={(event) => setReceiptLine(event.currentTarget.checked)} />
          <span>
            Cetak baris merek platform di struk franchise ini
            <small>
              Kalau dimatikan, struk semua tablet franchise ini tercetak tanpa baris itu, begitu juga video slideshow dan versi korannya.
              Tulisan kecil di layar tamu tidak ikut berubah. Admin franchise tidak bisa mengubahnya.
            </small>
          </span>
        </label>
        <div class="row">
          <button class="btn small primary" disabled={busy || receiptLine === row.receipt_line} onClick={() => void saveReceiptLine()}>
            {receiptLine === row.receipt_line ? 'Tersimpan' : 'Simpan'}
          </button>
        </div>
      </div>

      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Titip saldo</h2>
        <p class="hint">
          Franchise memilihnya sendiri di <b>Pengaturan</b> → <b>Cara bayar</b>: tamunya membayar QRIS ke akun DOKU platform, uangnya dicatat
          di menu <b>Dompet</b> franchise itu setelah dipotong biaya per transaksi, lalu dicairkan lewat menu <b>Pencairan</b>.
        </p>
        <p class="hint">
          {row.wallet_enabled ? (
            <>
              Franchise ini <b>memakai</b> titip saldo{row.wallet_agreed_at ? `, disetujui ${dateTime(row.wallet_agreed_at)}` : ''}.
            </>
          ) : row.wallet_agreed_at ? (
            `Franchise ini tidak memakai titip saldo sekarang. Terakhir memilihnya ${dateTime(row.wallet_agreed_at)}.`
          ) : (
            'Franchise ini belum pernah memilih titip saldo.'
          )}
        </p>
        <label class="check">
          <input type="checkbox" checked={walletAllowed} onChange={(event) => setWalletAllowed(event.currentTarget.checked)} />
          <span>
            Boleh memakai titip saldo
            <small>
              Kalau dimatikan, titip saldo langsung berhenti untuk franchise ini dan tidak bisa dipilihnya lagi: QR baru memakai kunci
              DOKU franchise sendiri (kalau ada). QR yang sudah terlanjur dibuat tetap diselesaikan, dan saldo yang terkumpul tetap bisa
              dicairkan. Menyalakannya lagi tidak mengaktifkan titip saldo; franchise memilihnya sendiri.
            </small>
          </span>
        </label>
        {row.wallet_available !== 0 && <p class="hint">Saldo yang belum dicairkan: {formatRupiah(row.wallet_available)}.</p>}
        <div class="row">
          <button class="btn small primary" disabled={busy || walletAllowed === !row.wallet_blocked} onClick={() => void saveWallet()}>
            {walletAllowed === !row.wallet_blocked ? 'Tersimpan' : 'Simpan'}
          </button>
        </div>
      </div>

      <div class="panel" style={{ boxShadow: 'none' }}>
        <h2>Akun admin franchise</h2>
        <p class="hint">Akun yang hanya bisa membuka franchise ini. Kamu sebagai superadmin tidak dihitung di sini.</p>
        <LoadState load={members} />
        {members.data?.length === 0 && <p class="hint">Belum ada. Tanpa akun admin, hanya superadmin yang bisa mengatur franchise ini.</p>}
        {members.data?.map((member) => (
          <div class="member" key={member.user_id}>
            <div>
              <b>{member.email}</b>
              <small class="hint">
                {member.last_sign_in_at ? `Terakhir masuk ${dateTime(member.last_sign_in_at)}` : 'Belum pernah masuk'}
                {member.must_change_password ? ' · masih memakai password sementara' : ''}
              </small>
            </div>
            <div class="row">
              <button class="btn small" disabled={busy} onClick={() => resetPassword(member)}>
                Password baru
              </button>
              <button
                class="btn small danger"
                disabled={busy}
                onClick={() => {
                  if (confirmRemove !== member.user_id) return setConfirmRemove(member.user_id);
                  void run(async () => {
                    await admin.removeMember(member.user_id);
                    setConfirmRemove('');
                    members.reload();
                    props.onSaved({ id: row.id, name: row.name });
                  }, `Akun ${member.email} dihapus.`);
                }}
              >
                {confirmRemove === member.user_id ? 'Yakin hapus?' : 'Hapus'}
              </button>
            </div>
          </div>
        ))}
        <form class="row" onSubmit={addMember}>
          <label class="field grow">
            <span>Tambah admin (email)</span>
            <input type="email" maxLength={200} value={email} placeholder="nama@contoh.id" onInput={(event) => setEmail(event.currentTarget.value)} />
          </label>
          <button class="btn small" disabled={busy || !email.trim()} style={{ alignSelf: 'flex-end' }}>
            + Tambah
          </button>
        </form>
      </div>

      <div class="panel span" style={{ boxShadow: 'none' }}>
        <h2>Hapus franchise</h2>
        <p class="hint">
          Menghapus <b>{row.name}</b> beserta semua tablet, transaksi, voucher, frame dan akun adminnya. Tidak bisa dibatalkan. Untuk
          menghentikan sementara, matikan "Franchise aktif" saja.
        </p>
        <div class="row">
          <label class="field grow">
            <span>Ketik nama franchise untuk menghapus</span>
            <input type="text" value={confirmDelete} placeholder={row.name} onInput={(event) => setConfirmDelete(event.currentTarget.value)} />
          </label>
          <button
            class="btn small danger"
            style={{ alignSelf: 'flex-end' }}
            disabled={busy || confirmDelete.trim() !== row.name}
            onClick={() =>
              void run(async () => {
                await admin.deleteFranchise(row.id);
                props.onDeleted();
              }, `Franchise ${row.name} dihapus.`)
            }
          >
            Hapus selamanya
          </button>
        </div>
      </div>
    </CardFlow>
  );
}
