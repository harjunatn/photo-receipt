-- Skema Supabase untuk platform booth dengan banyak franchise.
-- Tempel seluruh berkas ini di Supabase → SQL Editor → Run. Aman dijalankan ulang.
-- (Pindah dari skema lama satu-pemilik: jalankan supabase/reset.sql dulu. Itu MENGHAPUS semua data.)
--
-- Siapa boleh apa:
--   * Superadmin (pemilik platform) masuk dengan email + password dan boleh melihat serta mengubah
--     semua franchise. Akun pertama yang masuk ke dashboard menjadi superadmin, SEKALI saja; sesudah
--     itu superadmin hanya bisa ditambah lewat SQL (insert into public.superadmins ...).
--   * Admin franchise masuk dengan akun yang dibuatkan superadmin dan hanya melihat data
--     franchise-nya sendiri: perangkat, transaksi, voucher, frame, pengaturan.
--   * Tablet booth TIDAK punya akun. Tablet dipasangkan dengan kode perangkat + PIN, lalu hanya
--     bisa memanggil fungsi device_* di bawah dengan token rahasianya. Tabel tidak bisa dibaca
--     langsung oleh tablet maupun oleh orang yang hanya memegang anon key.
--   * Kunci pembayaran tiap franchise hanya bisa dibaca Edge Functions (service role).

-- ---------------------------------------------------------------- tabel

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- Pengaturan platform, satu baris: nama, akun media sosial, tulisan watermark, masa tenggang langganan.
create table if not exists public.platform (
  id int primary key default 1 check (id = 1),
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  -- Diisi saat akun pertama menjadi superadmin. Sesudah itu klaim otomatis tertutup untuk selamanya,
  -- juga kalau tabel superadmins suatu saat kosong (misalnya akunnya terhapus).
  superadmin_claimed_at timestamptz
);
alter table public.platform add column if not exists superadmin_claimed_at timestamptz;
-- Paket langganan booth: { "plans": [...], "promoUntil": "YYYY-MM-DD" | null }. Kosong = daftar bawaan
-- (sub_default_plans). Kolom tersendiri, bukan bagian dari config, supaya dashboard versi lama yang menyimpan
-- config tidak ikut menghapusnya. Dibaca dan diubah hanya lewat fungsi sub_plans dan admin_*_sub_plans.
alter table public.platform add column if not exists subscription jsonb not null default '{}'::jsonb;
insert into public.platform (id) values (1) on conflict (id) do nothing;
-- Nilai awal, sama dengan bawaan di aplikasi, supaya tablet, dashboard dan halaman unduh tamu memakai
-- nilai yang sama sebelum superadmin mengubahnya di Pengaturan platform.
update public.platform
  set config = '{"name": "Hello Snaply", "watermark": "didukung oleh Hello Snaply", "receiptLine": "in collaboration with @hellosnaply", "graceDays": 7}'::jsonb
  where id = 1 and config = '{}'::jsonb;
-- Baris merek yang masih persis bawaan lama ("@hellosnaply") menjadi keterangan kolaborasi: franchise yang memakai
-- mereknya sendiri tidak lagi terlihat punya dua akun, dan tetap jelas aplikasi ini milik siapa. Baris yang sudah
-- diganti superadmin di Pengaturan platform tidak disentuh.
update public.platform
  set config = jsonb_set(config, '{receiptLine}', '"in collaboration with @hellosnaply"'::jsonb)
  where id = 1 and config ->> 'receiptLine' = '@hellosnaply';

drop trigger if exists platform_touch on public.platform;
create trigger platform_touch before update on public.platform
  for each row execute function public.touch_updated_at();

create table if not exists public.superadmins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.franchises (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  -- Pengaturan yang sama untuk semua tablet franchise ini: nama outlet, logo, harga, cara bayar.
  config jsonb not null default '{}'::jsonb,
  -- Berubah setiap kali config berubah; tablet memakainya untuk tahu kapan harus mengambil ulang.
  config_at timestamptz not null default now(),
  -- false = dihentikan superadmin: booth berhenti menerima tamu.
  active boolean not null default true,
  -- Langganan berlaku sampai tanggal ini (termasuk). Kosong = tanpa batas.
  paid_until date,
  -- Catatan superadmin; tidak terlihat oleh admin franchise.
  note text,
  -- Edit foto AI di halaman unduh tamu. Dijual per franchise, jadi hanya superadmin yang menyalakannya
  -- (bukan bagian dari config, yang boleh diubah admin franchise).
  ai_enabled boolean not null default false,
  -- Paling banyak hasil AI franchise ini dalam satu bulan kalender.
  ai_monthly_limit int not null default 300 check (ai_monthly_limit between 0 and 100000),
  created_at timestamptz not null default now()
);
alter table public.franchises add column if not exists ai_enabled boolean not null default false;
-- Titip saldo: QRIS franchise ini dibayar ke akun DOKU milik platform, dan bersihnya (setelah biaya DOKU dan biaya
-- platform) dicatat sebagai saldo franchise untuk dicairkan. Admin franchise memilihnya sendiri di Pengaturan
-- (wallet_choose) dan menyetujui biayanya saat itu; superadmin bisa menghentikannya untuk satu franchise
-- (wallet_blocked), dan franchise yang dihentikan tidak pernah wallet_enabled.
alter table public.franchises add column if not exists wallet_enabled boolean not null default false;
-- Baris merek platform di bagian paling bawah struk (misalnya "in collaboration with @hellosnaply"). Menyala untuk semua franchise;
-- superadmin bisa mematikannya untuk franchise yang memakai mereknya sendiri. Tabletnya lalu menerima baris
-- kosong, sehingga struk, video slideshow, dan versi korannya tercetak tanpa baris itu.
alter table public.franchises add column if not exists receipt_line boolean not null default true;
-- Paket per booth: tanggal langganan franchise (paid_until) tidak dipakai; tiap booth berjalan selama paketnya
-- sendiri (devices.sub_until) masih berlaku. Paketnya dibeli admin franchise dari menu Booth Saya. Hanya
-- superadmin yang menyalakannya, per franchise.
alter table public.franchises add column if not exists per_booth boolean not null default false;
alter table public.franchises add column if not exists wallet_blocked boolean not null default false;
alter table public.franchises add column if not exists wallet_agreed_at timestamptz;
alter table public.franchises add column if not exists wallet_agreed_by uuid;
alter table public.franchises add column if not exists ai_monthly_limit int not null default 300 check (ai_monthly_limit between 0 and 100000);
-- Sebelumnya fitur ini dinyalakan sekaligus untuk semua franchise di Pengaturan platform. Kalau saat itu menyala,
-- semua franchise yang sudah ada ikut menyala dengan batas yang sama, sekali saja: tandanya di pengaturan
-- platform lalu dihapus, sehingga menjalankan berkas ini lagi tidak menyalakan ulang yang sudah dimatikan.
update public.franchises f
  set ai_enabled = true,
      ai_monthly_limit = case when (p.config -> 'ai' ->> 'monthlyLimit') ~ '^[0-9]{1,6}$'
                              then least((p.config -> 'ai' ->> 'monthlyLimit')::int, 100000) else 300 end
  from public.platform p
  where p.id = 1 and p.config -> 'ai' ->> 'enabled' = 'true';
update public.platform set config = config - 'ai' where id = 1 and config ? 'ai';

create or replace function public.franchise_touch_config()
returns trigger language plpgsql as $$
begin
  if new.config is distinct from old.config then
    new.config_at := clock_timestamp();
  end if;
  return new;
end;
$$;

drop trigger if exists franchise_touch on public.franchises;
create trigger franchise_touch before update on public.franchises
  for each row execute function public.franchise_touch_config();

-- Akun admin franchise. Satu akun hanya untuk satu franchise.
create table if not exists public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  -- Password masih buatan superadmin: dashboard meminta menggantinya saat pertama masuk.
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists members_franchise on public.members (franchise_id);

-- Akun keuangan: hanya mengurus pencairan titip saldo (halaman #finance). Bukan superadmin dan bukan admin
-- franchise, jadi tidak melihat dashboard, transaksi, atau foto franchise mana pun. Dibuat oleh superadmin.
create table if not exists public.finance_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Password masih buatan superadmin: halaman keuangan meminta menggantinya saat pertama masuk.
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

-- Admin grup: akun yang memantau beberapa franchise pilihan superadmin, misalnya pengawas satu wilayah. Ia
-- melihat dashboard franchise-franchise itu dan tidak lebih: tidak mengubah apa pun (semua perubahan tetap
-- lewat can_access), tidak melihat franchise lain, dan tidak punya menu superadmin. Dibuat oleh superadmin.
create table if not exists public.group_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Password masih buatan superadmin: dashboard meminta menggantinya saat pertama masuk.
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

-- Franchise mana saja yang dipantau tiap admin grup.
create table if not exists public.group_franchises (
  user_id uuid not null references public.group_admins (user_id) on delete cascade,
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  primary key (user_id, franchise_id)
);
create index if not exists group_franchises_franchise on public.group_franchises (franchise_id);

-- Sidik (hash) password yang dibuat superadmin, untuk akun yang wajib menggantinya. Selama tanda itu ada, akun
-- tidak boleh apa-apa selain mengganti password-nya; password_changed() baru melepasnya kalau password-nya memang
-- sudah berganti. Penting karena password awal franchise baru bisa sama untuk semua (12345678). Tidak terbaca lewat API.
create table if not exists public.temp_passwords (
  user_id uuid primary key references auth.users (id) on delete cascade,
  hash text,
  created_at timestamptz not null default now()
);
-- Akun yang sudah wajib mengganti password sebelum tabel ini ada (atau ditandai lewat dashboard yang lebih lama):
-- password-nya sekarang dianggap password buatan superadmin, jadi tandanya juga baru lepas setelah benar-benar diganti.
insert into public.temp_passwords (user_id, hash)
select u.id, u.encrypted_password from auth.users u
where exists (select 1 from public.members m where m.user_id = u.id and m.must_change_password)
   or exists (select 1 from public.finance_users x where x.user_id = u.id and x.must_change_password)
   or exists (select 1 from public.group_admins g where g.user_id = u.id and g.must_change_password)
on conflict (user_id) do nothing;

-- Kunci pembayaran (DOKU) tiap franchise. Hanya Edge Functions yang membaca dan menulisnya.
create table if not exists public.franchise_secrets (
  franchise_id uuid primary key references public.franchises (id) on delete cascade,
  -- Bagian yang tidak rahasia: clientId, merchantId, terminalId, postalCode, sandbox, publicKeyPem.
  doku jsonb not null default '{}'::jsonb,
  -- Secret Key dan private key, terenkripsi oleh Edge Function; kunci induknya hanya ada di sana.
  doku_sealed text,
  updated_at timestamptz not null default now()
);

-- Kode perangkat: 6 huruf/angka yang tidak mudah tertukar (tanpa I/1, O/0), dibuat di server supaya
-- tidak ada yang bisa menebak-nebak kode franchise lain lewat bentrokan.
create or replace function public.new_device_code()
returns text
language plpgsql volatile
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result text;
begin
  loop
    select string_agg(substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1), '') into result from generate_series(1, 6);
    exit when to_regclass('public.devices') is null or not exists (select 1 from public.devices where code = result);
  end loop;
  return result;
end;
$$;

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  -- Kode perangkat dan PIN diketik sekali di tablet untuk memasangkannya. Kodenya diisi oleh trigger di bawah.
  code text not null unique,
  pin text not null default lpad(floor(random() * 1000000)::int::text, 6, '0') check (pin ~ '^[0-9]{4,8}$'),
  pin_fails int not null default 0,
  -- SHA-256 dari token tablet; kosong selama belum dipasangkan.
  token_hash text unique,
  -- Id frame yang ditawarkan tablet ini, berurutan. null = tablet memakai pilihan standar.
  frames text[] check (frames is null or (cardinality(frames) <= 60 and octet_length(array_to_string(frames, ',')) <= 4000)),
  active boolean not null default true,
  status jsonb not null default '{}'::jsonb,
  -- Cadangan pengaturan yang diatur di tablet itu sendiri (printer, sesi & kamera, teks struk, riwayat,
  -- PIN petugas). Tablet pengganti yang dipasangkan dengan kode yang sama langsung memakainya.
  settings jsonb,
  settings_at timestamptz,
  paired_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists devices_franchise on public.devices (franchise_id);
-- Paket langganan booth ini berlaku sampai saat ini. Hanya dipakai di franchise dengan paket per booth, dan
-- hanya diubah oleh sub_settle (pembayaran paket yang lunas), tidak pernah dari dashboard.
alter table public.devices add column if not exists sub_until timestamptz;

create or replace function public.device_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.code is null then
    new.code := new_device_code();
  end if;
  return new;
end;
$$;

drop trigger if exists devices_code on public.devices;
create trigger devices_code before insert on public.devices
  for each row execute function public.device_before_insert();

-- Tagihan QRIS otomatis. Dibuat dan diperbarui hanya oleh Edge Functions (lihat supabase/functions).
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  device_name text not null,
  package_id text,
  package_name text,
  amount int not null check (amount > 0),
  -- pending: menunggu dibayar · paid: lunas · expired: QR habis waktunya · failed: gagal dibuat/ditolak
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'failed')),
  -- Nomor referensi kita yang dikirim ke penyedia pembayaran, dan nomor balasan dari mereka.
  partner_ref text not null unique,
  provider_ref text,
  qr_content text,
  expires_at timestamptz,
  paid_at timestamptz,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
-- Titip saldo: pembayaran yang masuk ke akun DOKU platform, dengan biaya yang berlaku saat QR-nya dibuat,
-- supaya riwayat lama tidak ikut berubah kalau tarifnya diganti.
alter table public.payments add column if not exists wallet boolean not null default false;
alter table public.payments add column if not exists fee_doku int not null default 0;
alter table public.payments add column if not exists fee_platform int not null default 0;
create index if not exists payments_franchise on public.payments (franchise_id, created_at desc);
create index if not exists payments_wallet on public.payments (franchise_id, paid_at desc) where wallet and status = 'paid';

-- Pesanan paket langganan satu booth. Dibayar lewat QRIS ke akun DOKU platform; begitu lunas, sub_settle
-- memperpanjang devices.sub_until. Dibuat oleh sub_begin, selebihnya hanya diubah Edge Functions.
create table if not exists public.sub_orders (
  id uuid primary key default gen_random_uuid(),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  device_name text not null,
  device_code text not null,
  plan_id text not null,
  plan_name text not null,
  days int not null check (days between 1 and 3660),
  -- Harga normal paket itu saat dipesan, dan yang benar-benar ditagih (harga promo kalau sedang berlaku).
  normal_price int not null check (normal_price > 0),
  amount int not null check (amount > 0),
  -- pending: menunggu dibayar · paid: lunas · expired: waktunya habis · failed: QR gagal dibuat/ditolak
  status text not null default 'pending' check (status in ('pending', 'paid', 'expired', 'failed')),
  -- Nomor invoice, yang juga menjadi nomor referensi kita di DOKU.
  invoice_no text not null unique,
  provider_ref text,
  qr_content text,
  expires_at timestamptz not null,
  paid_at timestamptz,
  -- Sampai kapan paket booth itu berlaku sesudah pembayaran ini.
  until_after timestamptz,
  created_by uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists sub_orders_franchise on public.sub_orders (franchise_id, created_at desc);
create index if not exists sub_orders_device on public.sub_orders (device_id, created_at desc);

-- Rekening tujuan pencairan saldo satu franchise, diisi admin franchise itu sendiri.
create table if not exists public.wallet_banks (
  franchise_id uuid primary key references public.franchises (id) on delete cascade,
  bank text not null check (length(trim(bank)) between 2 and 40),
  account_no text not null check (account_no ~ '^[0-9][0-9 .-]{3,28}[0-9]$'),
  holder text not null check (length(trim(holder)) between 2 and 80),
  updated_at timestamptz not null default now()
);

-- Pencairan saldo: diajukan admin franchise, ditransfer manual oleh superadmin atau akun keuangan, lalu ditandai.
create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  amount int not null check (amount > 0),
  -- requested: menunggu ditransfer · paid: sudah ditransfer · rejected: ditolak (saldonya kembali)
  status text not null default 'requested' check (status in ('requested', 'paid', 'rejected')),
  -- Salinan rekening tujuan saat diajukan: { bank, account_no, holder }.
  bank jsonb not null,
  requested_by uuid,
  requested_at timestamptz not null default now(),
  settled_at timestamptz,
  settled_by uuid,
  -- Catatan dari yang mentransfer: nomor bukti transfer, atau alasan penolakan.
  note text
);
-- Siapa yang menandai sudah ditransfer atau menolak: superadmin atau akun keuangan.
alter table public.payouts add column if not exists settled_by uuid;
create index if not exists payouts_franchise on public.payouts (franchise_id, requested_at desc);
create index if not exists payouts_open on public.payouts (requested_at) where status = 'requested';
create index if not exists payments_device on public.payments (device_id, created_at desc);

create table if not exists public.transactions (
  -- Dibuat di tablet, sehingga kiriman ulang saat internet putus-nyambung tidak menggandakan baris.
  id uuid primary key,
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  -- Salinan nama, supaya riwayat tetap terbaca setelah perangkatnya dihapus.
  device_name text not null,
  at timestamptz not null,
  session_no int,
  frame text,
  package text,
  price int not null default 0,
  method text not null check (method in ('free', 'voucher', 'qris', 'cash')),
  voucher_code text,
  prints int not null default 1,
  payment_id uuid references public.payments (id) on delete set null,
  share_code text,
  created_at timestamptz not null default now()
);
-- false: sesi tunai atau QRIS manual yang dimulai tanpa konfirmasi petugas (pengaturan franchise mematikannya),
-- supaya uangnya bisa dicocokkan belakangan.
alter table public.transactions add column if not exists staff_confirmed boolean not null default true;
-- true: lembar tambahan dari sesi yang sudah ada (cetak ulang yang dibayar lagi). Barisnya menambah uang dan
-- lembar, tetapi tidak dihitung sebagai sesi baru.
alter table public.transactions add column if not exists extra boolean not null default false;
create index if not exists transactions_franchise_at on public.transactions (franchise_id, at desc);
create index if not exists transactions_device_at on public.transactions (device_id, at desc);
create index if not exists transactions_share on public.transactions (share_code) where share_code is not null;
-- Satu pembayaran hanya untuk satu sesi.
create unique index if not exists transactions_payment on public.transactions (payment_id) where payment_id is not null;

create table if not exists public.vouchers (
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  -- Seperti yang dicetak: AWALAN-XXXXXX.
  code text not null check (length(code) between 3 and 40),
  -- Hanya huruf dan angka, huruf besar: tamu boleh mengetik tanpa tanda hubung.
  norm text generated always as (upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g'))) stored,
  label text check (label is null or length(label) <= 120),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  used_at timestamptz,
  used_by uuid references public.devices (id) on delete set null,
  used_by_name text,
  primary key (franchise_id, code),
  unique (franchise_id, norm)
);
create index if not exists vouchers_created on public.vouchers (franchise_id, created_at desc);

-- Hasil foto digital yang bisa diunduh tamu lewat QR di struk, selama 7 hari (sama dengan aturan hapus di R2).
-- Berkasnya ada di Cloudflare R2; di sini hanya catatan berkas mana yang sudah terunggah.
create table if not exists public.shares (
  -- Kode acak yang tercetak di struk (12 huruf/angka kecil). Sulit ditebak, jadi menjadi kuncinya.
  code text primary key check (code ~ '^[a-z0-9]{12}$'),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  device_id uuid references public.devices (id) on delete set null,
  device_name text not null,
  -- Per jenis berkas (photo, thumb, live, slideshow): {key, size, type, at}.
  files jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists shares_franchise on public.shares (franchise_id, created_at desc);
-- Masa simpan dulu 3 hari. Sesi yang berkasnya masih ada ikut menjadi 7 hari; yang sudah lewat tidak dihidupkan
-- lagi, karena berkasnya sudah dihapus R2.
update public.shares set expires_at = created_at + interval '7 days'
  where expires_at > now() and expires_at < created_at + interval '7 days';

-- Edit foto AI di halaman unduh tamu: satu baris untuk tiap percobaan mengubah satu foto sesi dengan satu gaya.
-- Dipakai untuk jatah (satu hasil per sesi), batas per franchise per bulan, dan hitungan biaya pemilik platform.
create table if not exists public.ai_edits (
  id uuid primary key default gen_random_uuid(),
  code text not null references public.shares (code) on delete cascade,
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  style text not null,
  -- Foto polos mana dari sesi itu yang diubah: p1 … p6.
  photo text not null,
  -- pending: sedang dikerjakan · done: jadi · failed: gagal atau ditolak AI (tidak menghabiskan jatah tamu)
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  -- Alasan kegagalan, untuk pemilik platform.
  detail text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists ai_edits_code on public.ai_edits (code);
create index if not exists ai_edits_franchise on public.ai_edits (franchise_id, created_at desc);

-- Contoh gambar tiap gaya edit foto AI, di tombol gaya halaman unduh tamu. Dibuat pemilik platform di Pengaturan
-- platform dari satu foto contoh: orang fiktif buatan AI atau foto yang boleh dipakai, tidak pernah foto tamu.
--   style  id gaya (supabase/functions/_shared/styles.ts), atau 'sample' untuk foto contohnya sendiri
--   url    alamat publik filenya di bucket Supabase Storage "media"
create table if not exists public.ai_examples (
  style text primary key check (style ~ '^[a-z0-9-]{1,40}$'),
  url text not null check (url ~ '^(https://|http://(localhost|127\.0\.0\.1)[:/])' and length(url) <= 600),
  updated_at timestamptz not null default now()
);

-- Frame buatan franchise sendiri: gambar dengan lubang transparan tempat foto.
create table if not exists public.frames (
  id uuid primary key default gen_random_uuid(),
  franchise_id uuid not null references public.franchises (id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 40),
  blurb text not null default '' check (length(blurb) <= 80),
  -- { width, height, slots: [{x, y, w, h}], print: 'ink' | 'dither' } dalam piksel gambar.
  layout jsonb not null check (jsonb_typeof(layout -> 'slots') = 'array' and jsonb_array_length(layout -> 'slots') between 1 and 6),
  -- Gambar frame (data URL) dan versi kecilnya untuk daftar.
  image text not null check (image ~ '^data:image/(png|webp|jpeg);base64,' and octet_length(image) <= 2600000),
  thumb text not null default '' check (thumb = '' or (thumb ~ '^data:image/(png|webp|jpeg);base64,' and octet_length(thumb) <= 200000)),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists frames_franchise on public.frames (franchise_id, created_at);

drop trigger if exists frames_touch on public.frames;
create trigger frames_touch before update on public.frames
  for each row execute function public.touch_updated_at();

-- Batas per franchise, supaya satu franchise tidak bisa memenuhi database yang dipakai bersama.
create or replace function public.enforce_quota()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  cap int := tg_argv[0]::int;
  over uuid;
begin
  execute format(
    'select t.franchise_id from public.%I t where t.franchise_id in (select franchise_id from added) group by 1 having count(*) > $1 limit 1',
    tg_table_name
  ) into over using cap;
  if over is not null then
    raise exception 'Batas % per franchise tercapai (%).', tg_table_name, cap using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

drop trigger if exists devices_quota on public.devices;
create trigger devices_quota after insert on public.devices
  referencing new table as added for each statement execute function public.enforce_quota('200');
drop trigger if exists frames_quota on public.frames;
create trigger frames_quota after insert on public.frames
  referencing new table as added for each statement execute function public.enforce_quota('20');
drop trigger if exists vouchers_quota on public.vouchers;
create trigger vouchers_quota after insert on public.vouchers
  referencing new table as added for each statement execute function public.enforce_quota('20000');

-- ---------------------------------------------------------------- siapa pemanggilnya

create or replace function public.is_superadmin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from superadmins where user_id = auth.uid());
$$;

-- Akun keuangan: boleh melihat dan menyelesaikan pengajuan pencairan, tidak lebih.
-- Akun yang masih memakai password buatan superadmin (must_change_password) tidak mendapat apa pun dari fungsi-fungsi
-- di bawah ini sampai password-nya diganti: whoami() tetap menjawab, supaya dashboard bisa memintanya.
create or replace function public.is_finance()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from finance_users where user_id = auth.uid() and not must_change_password);
$$;

-- Franchise milik akun yang sedang masuk; kosong untuk superadmin dan akun tak dikenal.
create or replace function public.my_franchise()
returns uuid
language sql stable security definer set search_path = public
as $$
  select franchise_id from members where user_id = auth.uid() and not must_change_password;
$$;

create or replace function public.can_access(p_franchise uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_franchise is not null and (
    exists (select 1 from superadmins where user_id = auth.uid())
    or exists (select 1 from members where user_id = auth.uid() and franchise_id = p_franchise and not must_change_password)
  );
$$;

-- Franchise yang dipantau akun yang sedang masuk sebagai admin grup; kosong untuk akun lain.
create or replace function public.my_group()
returns uuid[]
language sql stable security definer set search_path = public
as $$
  select coalesce(array_agg(gf.franchise_id), '{}'::uuid[])
  from group_franchises gf join group_admins g on g.user_id = gf.user_id
  where gf.user_id = auth.uid() and not g.must_change_password;
$$;

-- Boleh MELIHAT franchise ini: siapa pun yang boleh mengubahnya (can_access), dan admin grup yang
-- memantaunya. Hanya dipakai untuk membaca; apa pun yang mengubah tetap memeriksa can_access.
create or replace function public.can_view(p_franchise uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_franchise is not null and (
    can_access(p_franchise)
    or exists (select 1 from group_franchises gf join group_admins g on g.user_id = gf.user_id
               where gf.user_id = auth.uid() and gf.franchise_id = p_franchise and not g.must_change_password)
  );
$$;

-- Berapa hari booth masih jalan setelah langganan lewat.
create or replace function public.grace_days()
returns int
language sql stable security definer set search_path = public
as $$
  select case when (config ->> 'graceDays') ~ '^[0-9]{1,3}$' then (config ->> 'graceDays')::int else 7 end
  from platform where id = 1;
$$;

-- active: berjalan · grace: langganan lewat tetapi masih dalam masa tenggang ·
-- expired: masa tenggang habis · suspended: dihentikan superadmin.
create or replace function public.franchise_state(p_active boolean, p_paid_until date, p_grace int)
returns text
language sql stable
as $$
  select case
    when not p_active then 'suspended'
    when p_paid_until is null then 'active'
    when (now() at time zone 'Asia/Jakarta')::date <= p_paid_until then 'active'
    when (now() at time zone 'Asia/Jakarta')::date <= p_paid_until + greatest(coalesce(p_grace, 0), 0) then 'grace'
    else 'expired'
  end;
$$;

-- Keadaan satu booth. Di franchise dengan paket per booth: berjalan selama paket booth itu sendiri masih
-- berlaku, tanpa masa tenggang. Di franchise lain: mengikuti langganan franchisenya.
create or replace function public.booth_state(p_active boolean, p_paid_until date, p_grace int, p_per_booth boolean, p_sub_until timestamptz)
returns text
language sql stable
as $$
  select case
    when not p_active then 'suspended'
    when coalesce(p_per_booth, false) then case when p_sub_until is not null and p_sub_until > now() then 'active' else 'expired' end
    else public.franchise_state(p_active, p_paid_until, p_grace)
  end;
$$;

-- Tanggal langganan yang berlaku bagi franchise itu sendiri: dengan paket per booth tidak ada, karena yang
-- dihitung paket tiap booth.
create or replace function public.franchise_paid_until(p_paid_until date, p_per_booth boolean)
returns date
language sql immutable
as $$
  select case when coalesce(p_per_booth, false) then null else p_paid_until end;
$$;

-- Siapa akun ini bagi dashboard. Di pemasangan yang masih kosong, akun pertama yang masuk menjadi
-- superadmin. Klaim itu hanya terjadi sekali: begitu tercatat di platform.superadmin_claimed_at, ia
-- tidak terbuka lagi walaupun tabel superadmins kosong, dan tidak pernah berlaku kalau sudah ada franchise.
create or replace function public.whoami()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  m members;
  f franchises;
  claimed timestamptz;
begin
  if uid is null then
    return jsonb_build_object('error', 'signed-out');
  end if;
  if (select superadmin_claimed_at is null from platform where id = 1) then
    -- Baris platform dikunci, jadi dua akun yang masuk bersamaan tidak bisa sama-sama mengklaim.
    select superadmin_claimed_at into claimed from platform where id = 1 for update;
    if claimed is null
       and not exists (select 1 from superadmins)
       and not exists (select 1 from franchises)
       and not exists (select 1 from members) then
      insert into superadmins (user_id) values (uid);
      update platform set superadmin_claimed_at = now() where id = 1;
    end if;
  end if;
  select * into m from members where user_id = uid;
  if found then
    select * into f from franchises where id = m.franchise_id;
  end if;
  return jsonb_build_object(
    'user_id', uid,
    'superadmin', exists (select 1 from superadmins where user_id = uid),
    'finance', exists (select 1 from finance_users where user_id = uid),
    'group', exists (select 1 from group_admins where user_id = uid),
    'must_change_password', coalesce(m.must_change_password, false)
                            or coalesce((select must_change_password from finance_users where user_id = uid), false)
                            or coalesce((select must_change_password from group_admins where user_id = uid), false),
    'franchise', case when f.id is null then null else jsonb_build_object('id', f.id, 'name', f.name) end
  );
end;
$$;

-- Dipanggil dashboard setelah admin franchise, akun keuangan, atau admin grup mengganti password buatan superadmin.
-- Tandanya baru dilepas kalau password-nya memang sudah lain dari yang dibuat superadmin: memanggil fungsi ini
-- tanpa mengganti password tidak membuka apa-apa.
create or replace function public.password_changed()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from temp_passwords t join auth.users u on u.id = t.user_id
             where t.user_id = auth.uid() and u.encrypted_password is not distinct from t.hash) then
    return;
  end if;
  update members set must_change_password = false where user_id = auth.uid();
  update finance_users set must_change_password = false where user_id = auth.uid();
  update group_admins set must_change_password = false where user_id = auth.uid();
  delete from temp_passwords where user_id = auth.uid();
end;
$$;

-- Dicatat setiap kali superadmin membuat atau mengganti password sebuah akun (lewat Edge Function admin, sesudah
-- password-nya terpasang di Supabase Auth): sidik password itu, atau tidak ada apa-apa kalau akun tidak wajib menggantinya.
create or replace function public.remember_temp_password(p_user uuid, p_temp boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  delete from temp_passwords where user_id = p_user;
  if coalesce(p_temp, false) then
    insert into temp_passwords (user_id, hash)
    select u.id, u.encrypted_password from auth.users u where u.id = p_user;
  end if;
end;
$$;

-- Jam database, untuk dashboard: umur sebuah file tidak dinilai dari jam komputer yang mungkin tidak tepat.
create or replace function public.server_now()
returns timestamptz
language sql stable set search_path = public
as $$
  select now();
$$;

-- ---------------------------------------------------------------- hak akses

alter table public.platform enable row level security;
alter table public.superadmins enable row level security;
alter table public.franchises enable row level security;
alter table public.members enable row level security;
alter table public.finance_users enable row level security;
alter table public.franchise_secrets enable row level security;
alter table public.devices enable row level security;
alter table public.transactions enable row level security;
alter table public.vouchers enable row level security;
alter table public.payments enable row level security;
alter table public.sub_orders enable row level security;
alter table public.shares enable row level security;
alter table public.ai_edits enable row level security;
alter table public.ai_examples enable row level security;
alter table public.wallet_banks enable row level security;
alter table public.payouts enable row level security;
alter table public.frames enable row level security;
alter table public.group_admins enable row level security;
alter table public.group_franchises enable row level security;
alter table public.temp_passwords enable row level security;

revoke all on public.platform, public.superadmins, public.franchises, public.members, public.finance_users, public.franchise_secrets,
              public.devices, public.transactions, public.vouchers, public.payments, public.shares, public.frames,
              public.ai_edits, public.ai_examples, public.wallet_banks, public.payouts, public.group_admins, public.group_franchises,
              public.temp_passwords, public.sub_orders
  from anon, authenticated;

-- Platform: semua akun membaca; hanya superadmin mengubah.
drop policy if exists platform_read on public.platform;
create policy platform_read on public.platform for select to authenticated using (true);
drop policy if exists platform_write on public.platform;
create policy platform_write on public.platform for update to authenticated
  using ((select public.is_superadmin())) with check ((select public.is_superadmin()));
grant select (id, config, updated_at), update (config) on public.platform to authenticated;

-- Contoh gaya AI: superadmin membaca; mengubah lewat admin_ai_example_set. Tamu menerimanya lewat share-get.
drop policy if exists ai_examples_read on public.ai_examples;
create policy ai_examples_read on public.ai_examples for select to authenticated using ((select public.is_superadmin()));
grant select on public.ai_examples to authenticated;

-- Franchise: admin membaca miliknya sendiri (tanpa catatan superadmin), admin grup yang dipantaunya.
-- Perubahan lewat fungsi save_outlet (pengaturan) dan admin_* (nama, langganan), bukan langsung ke tabel.
drop policy if exists franchise_read on public.franchises;
create policy franchise_read on public.franchises for select to authenticated
  using ((select public.is_superadmin()) or id = (select public.my_franchise()) or id = any ((select public.my_group())::uuid[]));
grant select (id, name, config, config_at, active, paid_until, created_at) on public.franchises to authenticated;

-- Keanggotaan: tiap akun melihat barisnya sendiri. Ditulis hanya lewat Edge Function admin.
drop policy if exists member_read on public.members;
create policy member_read on public.members for select to authenticated
  using ((select public.is_superadmin()) or user_id = auth.uid());
grant select on public.members to authenticated;

-- superadmins, finance_users, group_admins, group_franchises dan franchise_secrets: tanpa policy, jadi
-- hanya lewat fungsi.
--
-- Admin grup hanya membaca. Di tabel yang juga ditulis dari dashboard (voucher, frame) ia mendapat aturan
-- baca tersendiri (group_read), sehingga aturan tulisnya tetap hanya untuk superadmin dan admin franchise.
-- Tabel devices tidak dibukanya sama sekali: kode pemasangan, PIN, dan cadangan pengaturan tablet ada di
-- sana, jadi admin grup membaca tablet lewat fungsi view_devices.

drop policy if exists tenant_all on public.devices;
create policy tenant_all on public.devices for all to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()))
  with check ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()));
-- Kode, token dan cadangan pengaturan tablet tidak bisa ditulis dari dashboard: kode dibuat server,
-- token hanya lewat pemasangan tablet, dan melepas tablet lewat fungsi device_unpair.
grant select, delete on public.devices to authenticated;
grant insert (franchise_id, name) on public.devices to authenticated;
grant update (name, pin, pin_fails, frames, active) on public.devices to authenticated;

drop policy if exists tenant_all on public.vouchers;
create policy tenant_all on public.vouchers for all to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()))
  with check ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()));
-- Voucher dibuat dan dihapus dari dashboard; yang menandainya terpakai hanya tablet (lewat fungsi).
grant select, delete on public.vouchers to authenticated;
grant insert (franchise_id, code, label, expires_at) on public.vouchers to authenticated;
drop policy if exists group_read on public.vouchers;
create policy group_read on public.vouchers for select to authenticated
  using (franchise_id = any ((select public.my_group())::uuid[]));

-- Dashboard mendapat kabar langsung saat voucher dipakai di booth (Supabase Realtime). Aturan akses di
-- atas tetap berlaku: setiap akun hanya menerima perubahan voucher franchise-nya sendiri. Dashboard hanya
-- mendengarkan UPDATE, karena kabar DELETE tidak disaring oleh aturan akses.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'vouchers'
     ) then
    alter publication supabase_realtime add table public.vouchers;
  end if;
end $$;

drop policy if exists tenant_all on public.frames;
create policy tenant_all on public.frames for all to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()))
  with check ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()));
grant select, insert, update, delete on public.frames to authenticated;
drop policy if exists group_read on public.frames;
create policy group_read on public.frames for select to authenticated
  using (franchise_id = any ((select public.my_group())::uuid[]));

-- Transaksi, pembayaran dan hasil foto hanya dibaca; yang menulis adalah tablet (lewat fungsi) dan Edge Functions.
drop policy if exists tenant_read on public.transactions;
create policy tenant_read on public.transactions for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.transactions to authenticated;

drop policy if exists tenant_read on public.payments;
create policy tenant_read on public.payments for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.payments to authenticated;

drop policy if exists tenant_read on public.shares;
create policy tenant_read on public.shares for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.shares to authenticated;

-- Rekening dan pencairan dibaca franchise-nya sendiri; yang menulis hanya fungsi wallet_* dan admin_payout_*.
drop policy if exists tenant_read on public.wallet_banks;
create policy tenant_read on public.wallet_banks for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.wallet_banks to authenticated;

drop policy if exists tenant_read on public.payouts;
create policy tenant_read on public.payouts for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.payouts to authenticated;

drop policy if exists tenant_read on public.ai_edits;
create policy tenant_read on public.ai_edits for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()) or franchise_id = any ((select public.my_group())::uuid[]));
grant select on public.ai_edits to authenticated;

-- ---------------------------------------------------------------- fungsi untuk tablet

create or replace function public.token_hash(p_token text)
returns text language sql immutable
as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

-- Memasangkan tablet. Satu booth hanya aktif di satu perangkat: memasangkan ulang membuat token baru, sehingga
-- perangkat lama dengan kode yang sama terputus pada sinkronisasi berikutnya (paling lama semenit). 'replaced'
-- memberi tahu perangkat baru bahwa ada sambungan lama yang baru saja diputusnya.
create or replace function public.device_pair(p_code text, p_pin text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  t text;
begin
  select * into d from devices where code = upper(trim(coalesce(p_code, ''))) for update;
  if not found then
    return jsonb_build_object('error', 'invalid');
  end if;
  if not d.active then
    return jsonb_build_object('error', 'inactive');
  end if;
  -- Sepuluh PIN salah mengunci kode ini sampai dibuatkan PIN baru di dashboard.
  if d.pin_fails >= 10 then
    return jsonb_build_object('error', 'locked');
  end if;
  if d.pin <> coalesce(p_pin, '') then
    update devices set pin_fails = pin_fails + 1 where id = d.id;
    return jsonb_build_object('error', 'invalid');
  end if;
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  update devices
    set token_hash = token_hash(t), pin_fails = 0, paired_at = now(), last_seen_at = now()
    where id = d.id;
  return jsonb_build_object('token', t, 'id', d.id, 'name', d.name, 'code', d.code, 'settings', d.settings,
                            'replaced', d.token_hash is not null);
end;
$$;

-- Detak tablet: melaporkan keadaannya dan mengambil pengaturan. Pengaturan franchise dan platform
-- hanya dikirim kalau berubah sejak versi yang sudah dipegang tablet (p_known). Keadaan langganan
-- dan versi frame buatan sendiri selalu dikirim.
create or replace function public.device_sync(p_token text, p_status jsonb default '{}'::jsonb, p_known text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  f franchises;
  pl platform;
  version text;
  grace int := grace_days();
  result jsonb;
begin
  update devices
    set last_seen_at = now(), status = coalesce(p_status, '{}'::jsonb)
    where token_hash = token_hash(p_token) and active
    returning * into d;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  select * into f from franchises where id = d.franchise_id;
  select * into pl from platform where id = 1;
  -- Ikut berubah saat edit foto AI atau baris merek di struk franchise ini dinyalakan atau dimatikan, supaya
  -- tablet mengambil ulang.
  version := f.config_at::text || '|' || pl.updated_at::text || '|' || f.ai_enabled::text || '|' || f.receipt_line::text;
  result := jsonb_build_object(
    'id', d.id,
    'name', d.name,
    'frames', to_jsonb(d.frames),
    'outlet_version', version,
    'franchise', jsonb_build_object('id', f.id, 'name', f.name),
    'subscription', jsonb_build_object(
      'active', f.active,
      -- Tablet versi lama hanya mengenal tanggal franchise. Untuk paket per booth ia menerima hari terakhir
      -- paket booth ini, tanpa masa tenggang, supaya ikut berhenti; tablet versi baru memakai booth_until.
      'paid_until', case when f.per_booth then coalesce((d.sub_until at time zone 'Asia/Jakarta')::date, date '2000-01-01') else f.paid_until end,
      'grace_days', case when f.per_booth then 0 else grace end,
      'per_booth', f.per_booth,
      'booth_until', case when f.per_booth then d.sub_until end,
      'state', booth_state(f.active, f.paid_until, grace, f.per_booth, d.sub_until)
    ),
    'frames_version', (
      select coalesce(max(updated_at)::text, '') || '#' || count(*)
      from frames where franchise_id = f.id and active
    )
  );
  if p_known is distinct from version then
    -- Tablet membaca tanda edit foto AI dari sini: saat menyala ia ikut mengunggah foto tanpa frame.
    result := result || jsonb_build_object(
      'outlet', f.config,
      'platform', pl.config || jsonb_build_object('ai', jsonb_build_object('enabled', f.ai_enabled))
                  -- Franchise yang baris merek platformnya dimatikan menerima baris kosong.
                  || case when f.receipt_line then '{}'::jsonb else jsonb_build_object('receiptLine', '') end
    );
  end if;
  return result;
end;
$$;

-- Frame buatan franchise untuk tablet ini. p_known: { "<id>": "<updated_at>" } yang sudah dipegang
-- tablet; hanya frame yang baru atau berubah yang dikirim lengkap dengan gambarnya.
create or replace function public.device_frames(p_token text, p_known jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  return jsonb_build_object(
    'ids', coalesce((
      select jsonb_agg(fr.id order by fr.created_at)
      from frames fr where fr.franchise_id = d.franchise_id and fr.active
    ), '[]'::jsonb),
    'frames', coalesce((
      select jsonb_agg(jsonb_build_object('id', fr.id, 'name', fr.name, 'blurb', fr.blurb, 'layout', fr.layout,
                                          'image', fr.image, 'updated_at', fr.updated_at::text) order by fr.created_at)
      from frames fr
      where fr.franchise_id = d.franchise_id and fr.active
        and coalesce(p_known, '{}'::jsonb) ->> fr.id::text is distinct from fr.updated_at::text
    ), '[]'::jsonb)
  );
end;
$$;

-- Menerima transaksi dari antrean tablet. Baris yang sudah pernah diterima dilewati.
create or replace function public.device_push(p_token text, p_rows jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 500 then
    return jsonb_build_object('error', 'bad-request');
  end if;
  insert into transactions (id, franchise_id, device_id, device_name, at, session_no, frame, package, price, method, voucher_code, prints, staff_confirmed, extra, payment_id, share_code)
  select r.id, d.franchise_id, d.id, d.name, r.at, r.session_no, left(r.frame, 80), left(r.package, 80),
         greatest(coalesce(r.price, 0), 0), r.method, left(r.voucher_code, 40), greatest(coalesce(r.prints, 1), 1),
         -- Tablet versi lama tidak mengirimnya; itu berarti dikonfirmasi, seperti cara kerjanya dulu.
         coalesce(r.staff_confirmed, true),
         coalesce(r.extra, false),
         -- Hanya pembayaran lunas milik tablet ini, dan yang belum dipakai sesi lain, yang boleh ditautkan.
         (select p.id from payments p
           where p.id = r.payment_id and p.device_id = d.id and p.status = 'paid'
             and not exists (select 1 from transactions t where t.payment_id = p.id)),
         case when r.share_code ~ '^[a-z0-9]{12}$' then r.share_code end
  from jsonb_to_recordset(p_rows)
    as r(id uuid, at timestamptz, session_no int, frame text, package text, price int, method text, voucher_code text, prints int,
         staff_confirmed boolean, extra boolean, payment_id uuid, share_code text)
  where r.id is not null and r.at is not null and r.method in ('free', 'voucher', 'qris', 'cash')
  on conflict (id) do nothing;
  return jsonb_build_object('ok', true);
end;
$$;

-- Memakai voucher franchise tablet ini. Satu pernyataan UPDATE, jadi dua tablet yang mengetik
-- kode yang sama pada detik yang sama tidak bisa sama-sama berhasil.
create or replace function public.device_redeem_voucher(p_token text, p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  f franchises;
  v vouchers;
  wanted text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('status', 'unpaired');
  end if;
  select * into f from franchises where id = d.franchise_id;
  if booth_state(f.active, f.paid_until, grace_days(), f.per_booth, d.sub_until) in ('expired', 'suspended') then
    return jsonb_build_object('status', 'subscription');
  end if;
  update vouchers
    set used_at = now(), used_by = d.id, used_by_name = d.name
    where franchise_id = d.franchise_id and norm = wanted and used_at is null and (expires_at is null or expires_at > now())
    returning * into v;
  if found then
    return jsonb_build_object('status', 'ok', 'code', v.code);
  end if;
  select * into v from vouchers where franchise_id = d.franchise_id and norm = wanted;
  if not found then
    return jsonb_build_object('status', 'not-found');
  end if;
  return jsonb_build_object('status', case when v.used_at is not null then 'used' else 'expired' end);
end;
$$;

-- Laporan untuk layar petugas di tablet: hanya transaksi tablet itu sendiri.
create or replace function public.device_stats(p_token text, p_from timestamptz, p_to timestamptz, p_tz text default 'Asia/Jakarta')
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  zone text := coalesce((select name from pg_timezone_names where name = p_tz), 'Asia/Jakarta');
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  return jsonb_build_object('rows', coalesce((
    select jsonb_agg(jsonb_build_object('day', s.day, 'device_id', d.id, 'device_name', d.name, 'method', s.method,
                                        'sessions', s.sessions, 'prints', s.prints, 'revenue', s.revenue))
    from (
      select (t.at at time zone zone)::date as day, t.method, count(*) as sessions, coalesce(sum(t.prints), 0) as prints,
             coalesce(sum(case when t.method in ('qris', 'cash') then t.price else 0 end), 0) as revenue
      from transactions t
      where t.device_id = d.id and t.franchise_id = d.franchise_id and t.at >= p_from and t.at < p_to
      group by 1, 2
    ) s
  ), '[]'::jsonb));
end;
$$;

create or replace function public.device_transactions(p_token text, p_from timestamptz, p_to timestamptz,
                                                      p_method text default null, p_offset int default 0, p_limit int default 50)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  return jsonb_build_object(
    'total', (select count(*) from transactions t
              where t.device_id = d.id and t.franchise_id = d.franchise_id and t.at >= p_from and t.at < p_to
                and (p_method is null or t.method = p_method)),
    'rows', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.at desc)
      from (
        select t.id, t.device_id, t.device_name, t.at, t.session_no, t.frame, t.package, t.price, t.method, t.voucher_code, t.prints, t.share_code,
               t.staff_confirmed
        from transactions t
        where t.device_id = d.id and t.franchise_id = d.franchise_id and t.at >= p_from and t.at < p_to
          and (p_method is null or t.method = p_method)
        order by t.at desc
        offset greatest(coalesce(p_offset, 0), 0)
        limit least(greatest(coalesce(p_limit, 50), 1), 1000)
      ) x
    ), '[]'::jsonb)
  );
end;
$$;

-- Tablet mencadangkan pengaturannya sendiri. Hanya objek JSON yang kecil yang diterima.
create or replace function public.device_save_settings(p_token text, p_settings jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if jsonb_typeof(p_settings) is distinct from 'object' or octet_length(p_settings::text) > 65536 then
    return jsonb_build_object('error', 'invalid');
  end if;
  update devices
    set settings = p_settings, settings_at = now(), last_seen_at = now()
    where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Nama dan tulisan platform yang memang tampil di setiap booth dan struk. Boleh dibaca siapa saja,
-- supaya tablet yang belum dipasangkan menampilkan nama platform, bukan nama salah satu franchise.
create or replace function public.platform_public()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object('name', config -> 'name', 'watermark', config -> 'watermark', 'receiptLine', config -> 'receiptLine')
  from platform where id = 1;
$$;
grant execute on function public.platform_public() to anon, authenticated;

revoke execute on function public.token_hash(text) from public, anon, authenticated;
revoke execute on function public.new_device_code() from public, anon, authenticated;
revoke execute on function public.franchise_state(boolean, date, int) from public, anon, authenticated;
revoke execute on function public.booth_state(boolean, date, int, boolean, timestamptz) from public, anon, authenticated;
revoke execute on function public.franchise_paid_until(date, boolean) from public, anon, authenticated;
revoke execute on function public.enforce_quota() from public, anon, authenticated;
revoke execute on function public.device_before_insert() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
revoke execute on function public.franchise_touch_config() from public, anon, authenticated;
grant execute on function public.device_pair(text, text) to anon, authenticated;
grant execute on function public.device_sync(text, jsonb, text) to anon, authenticated;
grant execute on function public.device_frames(text, jsonb) to anon, authenticated;
grant execute on function public.device_push(text, jsonb) to anon, authenticated;
grant execute on function public.device_redeem_voucher(text, text) to anon, authenticated;
grant execute on function public.device_stats(text, timestamptz, timestamptz, text) to anon, authenticated;
grant execute on function public.device_transactions(text, timestamptz, timestamptz, text, int, int) to anon, authenticated;
grant execute on function public.device_save_settings(text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------- fungsi untuk dashboard

revoke execute on function public.is_superadmin() from public, anon;
revoke execute on function public.is_finance() from public, anon;
revoke execute on function public.my_franchise() from public, anon;
revoke execute on function public.can_access(uuid) from public, anon;
revoke execute on function public.my_group() from public, anon;
revoke execute on function public.can_view(uuid) from public, anon;
revoke execute on function public.whoami() from public, anon;
revoke execute on function public.password_changed() from public, anon;
revoke execute on function public.server_now() from public, anon;
grant execute on function public.is_superadmin() to authenticated;
grant execute on function public.is_finance() to authenticated;
grant execute on function public.my_franchise() to authenticated;
grant execute on function public.can_access(uuid) to authenticated;
grant execute on function public.my_group() to authenticated;
grant execute on function public.can_view(uuid) to authenticated;
grant execute on function public.whoami() to authenticated;
grant execute on function public.password_changed() to authenticated;
grant execute on function public.server_now() to authenticated;
-- Hanya dipanggil dari dalam fungsi svc_* di bawah.
revoke execute on function public.remember_temp_password(uuid, boolean) from public, anon, authenticated;

-- Keadaan langganan satu franchise, untuk spanduk di dashboard.
create or replace function public.franchise_status(p_franchise uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  f franchises;
  grace int := grace_days();
begin
  if not can_view(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into f from franchises where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object(
    'id', f.id, 'name', f.name, 'active', f.active, 'paid_until', franchise_paid_until(f.paid_until, f.per_booth), 'grace_days', grace,
    'state', franchise_state(f.active, franchise_paid_until(f.paid_until, f.per_booth), grace),
    'per_booth', f.per_booth,
    'today', (now() at time zone 'Asia/Jakarta')::date,
    -- Menu Dompet tampil selama titip saldo menyala, atau masih ada riwayatnya.
    'wallet', f.wallet_enabled or exists (select 1 from payments p where p.franchise_id = f.id and p.wallet)
  );
end;
$$;

-- Melepas tablet dari sebuah perangkat: tokennya dihapus, jadi tablet itu harus dipasangkan lagi.
create or replace function public.device_unpair(p_device uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  update devices set token_hash = null
    where id = p_device and can_access(franchise_id);
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Menyimpan pengaturan franchise (nama outlet, logo, harga, cara bayar).
create or replace function public.save_outlet(p_franchise uuid, p_config jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not can_access(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if jsonb_typeof(p_config) is distinct from 'object' or octet_length(p_config::text) > 2000000 then
    return jsonb_build_object('error', 'invalid');
  end if;
  -- Dashboard versi lama tidak mengenal layar sambutan dan menyimpan tanpa itu: yang sudah tersimpan dipertahankan.
  update franchises
  set config = case when p_config ? 'welcome' or config -> 'welcome' is null then p_config
                    else p_config || jsonb_build_object('welcome', config -> 'welcome') end
  where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Ringkasan per hari, per perangkat, per cara bayar. Omzet hanya menghitung uang yang
-- benar-benar diterima (QRIS dan tunai); voucher dan sesi gratis dihitung nol.
-- Tanpa p_franchise: semua franchise yang boleh dilihat pemanggil.
create or replace function public.stats_daily(p_from timestamptz, p_to timestamptz, p_tz text default 'Asia/Jakarta', p_franchise uuid default null)
returns table (day date, device_id uuid, device_name text, method text, sessions bigint, prints bigint, revenue bigint)
language sql stable security invoker set search_path = public
as $$
  select (t.at at time zone p_tz)::date, t.device_id, t.device_name, t.method,
         -- Cetak ulang berbayar menambah lembar dan uang, bukan sesi.
         count(*) filter (where not t.extra), coalesce(sum(t.prints), 0),
         coalesce(sum(case when t.method in ('qris', 'cash') then t.price else 0 end), 0)
  from transactions t
  where t.at >= p_from and t.at < p_to and (p_franchise is null or t.franchise_id = p_franchise)
  group by 1, t.device_id, t.device_name, t.method;
$$;

-- Jumlah voucher per status, untuk kartu ringkasan di menu Voucher.
create or replace function public.voucher_counts(p_franchise uuid default null)
returns jsonb
language sql stable security invoker set search_path = public
as $$
  select jsonb_build_object(
    'active', count(*) filter (where used_at is null and (expires_at is null or expires_at > now())),
    'used', count(*) filter (where used_at is not null),
    'expired', count(*) filter (where used_at is null and expires_at <= now())
  )
  from vouchers
  where p_franchise is null or franchise_id = p_franchise;
$$;

revoke execute on function public.grace_days() from public, anon;
grant execute on function public.grace_days() to authenticated, service_role;
grant execute on function public.franchise_status(uuid) to authenticated;
grant execute on function public.device_unpair(uuid) to authenticated;
revoke execute on function public.device_unpair(uuid) from public, anon;
grant execute on function public.save_outlet(uuid, jsonb) to authenticated;
grant execute on function public.stats_daily(timestamptz, timestamptz, text, uuid) to authenticated;
grant execute on function public.voucher_counts(uuid) to authenticated;
revoke execute on function public.franchise_status(uuid) from public, anon;
revoke execute on function public.save_outlet(uuid, jsonb) from public, anon;
revoke execute on function public.stats_daily(timestamptz, timestamptz, text, uuid) from public, anon;
revoke execute on function public.voucher_counts(uuid) from public, anon;

-- ---------------------------------------------------------------- fungsi untuk admin grup

-- Franchise yang dipantau admin grup yang sedang masuk, dengan keadaan langganan dan ringkasan 30 hari
-- terakhir. Seperti daftar milik superadmin, tetapi tanpa catatan superadmin, saldo dompet, dan pengaturan AI.
create or replace function public.group_overview()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  grace int := grace_days();
begin
  -- Seperti my_group(): akun yang masih memakai password buatan superadmin belum melihat apa-apa.
  if not exists (select 1 from group_admins where user_id = auth.uid() and not must_change_password) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('today', (now() at time zone 'Asia/Jakarta')::date, 'grace_days', grace, 'franchises', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'active', f.active, 'paid_until', franchise_paid_until(f.paid_until, f.per_booth),
      'state', franchise_state(f.active, franchise_paid_until(f.paid_until, f.per_booth), grace), 'per_booth', f.per_booth,
      'created_at', f.created_at,
      'devices', (select count(*) from devices d where d.franchise_id = f.id),
      'devices_online', (select count(*) from devices d where d.franchise_id = f.id and d.last_seen_at > now() - interval '3 minutes'),
      'last_seen_at', (select max(d.last_seen_at) from devices d where d.franchise_id = f.id),
      'sessions_30d', (select count(*) from transactions t where t.franchise_id = f.id and not t.extra and t.at > now() - interval '30 days'),
      'revenue_30d', (select coalesce(sum(case when t.method in ('qris', 'cash') then t.price else 0 end), 0)
                      from transactions t where t.franchise_id = f.id and t.at > now() - interval '30 days')
    ) order by f.name)
    from franchises f
    join group_franchises g on g.franchise_id = f.id and g.user_id = auth.uid()
  ), '[]'::jsonb));
end;
$$;

-- Tablet sebuah franchise untuk yang hanya memantau: tanpa kode pemasangan, PIN, dan cadangan pengaturannya,
-- karena dengan kode dan PIN orang bisa memasang tablet lain ke franchise itu.
create or replace function public.view_devices(p_franchise uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not can_view(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('devices', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'frames', d.frames, 'active', d.active, 'status', d.status,
      'paired', d.token_hash is not null, 'paired_at', d.paired_at, 'last_seen_at', d.last_seen_at,
      'settings_at', d.settings_at, 'created_at', d.created_at, 'sub_until', d.sub_until
    ) order by d.created_at)
    from devices d where d.franchise_id = p_franchise
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.group_overview() from public, anon;
revoke execute on function public.view_devices(uuid) from public, anon;
grant execute on function public.group_overview() to authenticated;
grant execute on function public.view_devices(uuid) to authenticated;

-- ---------------------------------------------------------------- fungsi untuk superadmin

-- Semua admin grup dengan franchise yang dipantau masing-masing, hanya untuk superadmin.
create or replace function public.admin_groups()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('users', coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', x.user_id, 'email', u.email, 'created_at', x.created_at,
      'last_sign_in_at', u.last_sign_in_at, 'must_change_password', x.must_change_password,
      'franchises', coalesce((select jsonb_agg(g.franchise_id) from group_franchises g where g.user_id = x.user_id), '[]'::jsonb)
    ) order by x.created_at)
    from group_admins x join auth.users u on u.id = x.user_id
  ), '[]'::jsonb));
end;
$$;

-- Superadmin menentukan franchise mana saja yang dipantau satu admin grup; daftar ini menggantikan yang lama.
-- Franchise yang tidak dikenal diabaikan.
create or replace function public.admin_group_set(p_user uuid, p_franchises uuid[])
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if not exists (select 1 from group_admins where user_id = p_user) then
    return jsonb_build_object('error', 'not-found');
  end if;
  delete from group_franchises where user_id = p_user and not (franchise_id = any (coalesce(p_franchises, '{}'::uuid[])));
  insert into group_franchises (user_id, franchise_id)
  select p_user, f.id from franchises f where f.id = any (coalesce(p_franchises, '{}'::uuid[]))
  on conflict do nothing;
  return jsonb_build_object('ok', true, 'count', (select count(*) from group_franchises where user_id = p_user));
end;
$$;

revoke execute on function public.admin_groups() from public, anon;
revoke execute on function public.admin_group_set(uuid, uuid[]) from public, anon;
grant execute on function public.admin_groups() to authenticated;
grant execute on function public.admin_group_set(uuid, uuid[]) to authenticated;

-- Semua franchise dengan keadaan langganan dan ringkasan 30 hari terakhir.
create or replace function public.admin_franchises()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  grace int := grace_days();
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('today', (now() at time zone 'Asia/Jakarta')::date, 'grace_days', grace, 'franchises', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', f.id, 'name', f.name, 'active', f.active, 'paid_until', f.paid_until, 'note', f.note,
      'state', franchise_state(f.active, franchise_paid_until(f.paid_until, f.per_booth), grace), 'per_booth', f.per_booth,
      'created_at', f.created_at,
      'ai_enabled', f.ai_enabled, 'ai_monthly_limit', f.ai_monthly_limit, 'receipt_line', f.receipt_line,
      'wallet_enabled', f.wallet_enabled, 'wallet_blocked', f.wallet_blocked, 'wallet_agreed_at', f.wallet_agreed_at,
      'wallet_available', wallet_available(f.id),
      'ai_month', (select count(*) from ai_edits e where e.franchise_id = f.id and e.status = 'done'
                    and e.created_at >= date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'),
      'devices', (select count(*) from devices d where d.franchise_id = f.id),
      'devices_online', (select count(*) from devices d where d.franchise_id = f.id and d.last_seen_at > now() - interval '3 minutes'),
      'last_seen_at', (select max(d.last_seen_at) from devices d where d.franchise_id = f.id),
      'members', (select count(*) from members m where m.franchise_id = f.id),
      'sessions_30d', (select count(*) from transactions t where t.franchise_id = f.id and not t.extra and t.at > now() - interval '30 days'),
      'revenue_30d', (select coalesce(sum(case when t.method in ('qris', 'cash') then t.price else 0 end), 0)
                      from transactions t where t.franchise_id = f.id and t.at > now() - interval '30 days')
    ) order by f.created_at)
    from franchises f
  ), '[]'::jsonb));
end;
$$;

-- Membuat (p_id kosong) atau mengubah franchise: nama, aktif/berhenti, langganan sampai, catatan.
create or replace function public.admin_save_franchise(p_id uuid, p_name text, p_active boolean, p_paid_until date, p_note text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  result uuid;
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 80 then
    return jsonb_build_object('error', 'name');
  end if;
  if p_id is null then
    -- Layar tamu tablet franchise baru langsung memakai namanya sendiri, sampai diganti di Pengaturan.
    insert into franchises (name, active, paid_until, note, config)
    values (trim(p_name), coalesce(p_active, true), p_paid_until, nullif(trim(coalesce(p_note, '')), ''),
            jsonb_build_object('brand', jsonb_build_object('title', trim(p_name))))
    returning id into result;
  else
    update franchises
      set name = trim(p_name), active = coalesce(p_active, true), paid_until = p_paid_until,
          note = nullif(trim(coalesce(p_note, '')), '')
      where id = p_id
      returning id into result;
    if result is null then
      return jsonb_build_object('error', 'not-found');
    end if;
  end if;
  return jsonb_build_object('ok', true, 'id', result);
end;
$$;

-- Akun admin sebuah franchise, dengan emailnya.
create or replace function public.admin_members(p_franchise uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('members', coalesce((
    select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email, 'created_at', m.created_at,
                                        'last_sign_in_at', u.last_sign_in_at, 'must_change_password', m.must_change_password)
                     order by m.created_at)
    from members m join auth.users u on u.id = m.user_id
    where m.franchise_id = p_franchise
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.admin_franchises() from public, anon;
revoke execute on function public.admin_save_franchise(uuid, text, boolean, date, text) from public, anon;
revoke execute on function public.admin_members(uuid) from public, anon;
grant execute on function public.admin_franchises() to authenticated;
grant execute on function public.admin_save_franchise(uuid, text, boolean, date, text) to authenticated;
grant execute on function public.admin_members(uuid) to authenticated;

-- ---------------------------------------------------------------- akun dan kunci (hanya untuk Edge Functions)
--
-- Fungsi svc_* dipanggil Edge Functions dengan service role, setelah fungsi itu sendiri memeriksa
-- siapa pemanggilnya. Pemegang anon/publishable key dan akun dashboard tidak bisa memanggilnya.

create or replace function public.svc_is_superadmin(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from superadmins where user_id = p_user);
$$;

create or replace function public.svc_can_access(p_user uuid, p_franchise uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from franchises where id = p_franchise) and (
    exists (select 1 from superadmins where user_id = p_user)
    or exists (select 1 from members where user_id = p_user and franchise_id = p_franchise and not must_change_password)
  );
$$;

-- Akun dengan email ini, kalau sudah ada: id-nya, dan apakah sudah terpakai (superadmin, akun keuangan, admin grup, atau admin franchise).
create or replace function public.svc_user_by_email(p_email text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select jsonb_build_object(
      'user_id', u.id,
      'superadmin', exists (select 1 from superadmins s where s.user_id = u.id),
      'finance', exists (select 1 from finance_users x where x.user_id = u.id),
      'group', exists (select 1 from group_admins g where g.user_id = u.id),
      'franchise_id', (select m.franchise_id from members m where m.user_id = u.id)
    )
    from auth.users u where lower(u.email) = lower(trim(p_email))
    limit 1
  ), '{}'::jsonb);
$$;

create or replace function public.svc_member_add(p_user uuid, p_franchise uuid, p_temp boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (select 1 from franchises where id = p_franchise) then
    return jsonb_build_object('error', 'not-found');
  end if;
  -- Satu akun satu peran: akun keuangan atau admin grup tidak sekaligus menjadi admin franchise.
  if exists (select 1 from finance_users where user_id = p_user) or exists (select 1 from group_admins where user_id = p_user) then
    return jsonb_build_object('error', 'taken');
  end if;
  insert into members (user_id, franchise_id, must_change_password)
  values (p_user, p_franchise, coalesce(p_temp, false))
  on conflict (user_id) do nothing;
  if not exists (select 1 from members where user_id = p_user and franchise_id = p_franchise) then
    return jsonb_build_object('error', 'taken');
  end if;
  perform remember_temp_password(p_user, p_temp);
  return jsonb_build_object('ok', true);
end;
$$;

-- Franchise sebuah akun admin (kosong kalau bukan admin franchise mana pun), untuk memeriksa sebelum mengubahnya.
create or replace function public.svc_member_of(p_user uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'franchise_id', (select franchise_id from members where user_id = p_user),
    'superadmin', exists (select 1 from superadmins where user_id = p_user),
    'finance', exists (select 1 from finance_users where user_id = p_user),
    'group', exists (select 1 from group_admins where user_id = p_user)
  );
$$;

-- Akun keuangan: satu akun satu peran, jadi tidak untuk superadmin, admin franchise, atau admin grup.
create or replace function public.svc_finance_add(p_user uuid, p_temp boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from superadmins where user_id = p_user) or exists (select 1 from members where user_id = p_user)
     or exists (select 1 from group_admins where user_id = p_user) then
    return jsonb_build_object('error', 'taken');
  end if;
  insert into finance_users (user_id, must_change_password)
  values (p_user, coalesce(p_temp, false))
  on conflict (user_id) do nothing;
  perform remember_temp_password(p_user, p_temp);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.svc_finance_flag(p_user uuid, p_temp boolean)
returns void
language sql security definer set search_path = public
as $$
  update finance_users set must_change_password = coalesce(p_temp, false) where user_id = p_user;
  select remember_temp_password(p_user, p_temp);
$$;

create or replace function public.svc_finance_remove(p_user uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from finance_users where user_id = p_user;
$$;

-- Admin grup: satu akun satu peran, jadi tidak untuk superadmin, admin franchise, atau akun keuangan.
create or replace function public.svc_group_add(p_user uuid, p_temp boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if exists (select 1 from superadmins where user_id = p_user) or exists (select 1 from members where user_id = p_user)
     or exists (select 1 from finance_users where user_id = p_user) then
    return jsonb_build_object('error', 'taken');
  end if;
  insert into group_admins (user_id, must_change_password)
  values (p_user, coalesce(p_temp, false))
  on conflict (user_id) do nothing;
  perform remember_temp_password(p_user, p_temp);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.svc_group_flag(p_user uuid, p_temp boolean)
returns void
language sql security definer set search_path = public
as $$
  update group_admins set must_change_password = coalesce(p_temp, false) where user_id = p_user;
  select remember_temp_password(p_user, p_temp);
$$;

-- Franchise yang dipantaunya ikut terhapus (on delete cascade).
create or replace function public.svc_group_remove(p_user uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from group_admins where user_id = p_user;
$$;

create or replace function public.svc_member_flag(p_user uuid, p_temp boolean)
returns void
language sql security definer set search_path = public
as $$
  update members set must_change_password = coalesce(p_temp, false) where user_id = p_user;
  select remember_temp_password(p_user, p_temp);
$$;

create or replace function public.svc_member_remove(p_user uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from members where user_id = p_user;
$$;

-- Akun admin sebuah franchise yang bukan superadmin: login mereka ikut dihapus saat franchise dihapus.
create or replace function public.svc_franchise_members(p_franchise uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(jsonb_agg(m.user_id), '[]'::jsonb)
  from members m
  where m.franchise_id = p_franchise and not exists (select 1 from superadmins s where s.user_id = m.user_id);
$$;

-- Menghapus franchise beserta SEMUA datanya (perangkat, transaksi, voucher, frame, keanggotaan adminnya).
create or replace function public.svc_franchise_delete(p_franchise uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  delete from franchises where id = p_franchise;
  return found;
end;
$$;

-- Kunci DOKU sebuah franchise: bagian terbuka dan bagian terenkripsi.
create or replace function public.svc_doku_get(p_franchise uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce((
    select jsonb_build_object('doku', s.doku, 'sealed', s.doku_sealed, 'updated_at', s.updated_at)
    from franchise_secrets s where s.franchise_id = p_franchise
  ), '{}'::jsonb);
$$;

create or replace function public.svc_doku_save(p_franchise uuid, p_doku jsonb, p_sealed text)
returns void
language sql security definer set search_path = public
as $$
  insert into franchise_secrets (franchise_id, doku, doku_sealed, updated_at)
  values (p_franchise, coalesce(p_doku, '{}'::jsonb), p_sealed, now())
  on conflict (franchise_id) do update
    set doku = excluded.doku, doku_sealed = excluded.doku_sealed, updated_at = now();
$$;

create or replace function public.svc_doku_clear(p_franchise uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from franchise_secrets where franchise_id = p_franchise;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'svc_is_superadmin(uuid)', 'svc_can_access(uuid, uuid)', 'svc_user_by_email(text)', 'svc_member_add(uuid, uuid, boolean)',
    'svc_member_of(uuid)', 'svc_member_flag(uuid, boolean)', 'svc_member_remove(uuid)',
    'svc_finance_add(uuid, boolean)', 'svc_finance_flag(uuid, boolean)', 'svc_finance_remove(uuid)',
    'svc_group_add(uuid, boolean)', 'svc_group_flag(uuid, boolean)', 'svc_group_remove(uuid)',
    'svc_franchise_members(uuid)', 'svc_franchise_delete(uuid)',
    'svc_doku_get(uuid)', 'svc_doku_save(uuid, jsonb, text)', 'svc_doku_clear(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- pembayaran QRIS (hanya untuk Edge Functions)
--
-- Fungsi payment_* dipanggil oleh Edge Functions dengan service role. Tablet dan pemegang
-- anon/publishable key tidak bisa memanggilnya langsung.

-- Membuka tagihan untuk satu pilihan harga. Nominal diambil dari pengaturan franchise di server,
-- bukan dari tablet, sehingga tablet tidak bisa meminta QR dengan harga yang diubah.
create or replace function public.payment_begin(p_token text, p_package_id text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  f franchises;
  cfg jsonb;
  pkg jsonb;
  price int;
  p payments;
  fee record;
  cut_doku int := 0;
  cut_platform int := 0;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  select * into f from franchises where id = d.franchise_id;
  if booth_state(f.active, f.paid_until, grace_days(), f.per_booth, d.sub_until) in ('expired', 'suspended') then
    return jsonb_build_object('error', 'subscription');
  end if;
  cfg := f.config;
  if coalesce((cfg #>> '{payment,qris}')::boolean, false) is not true
     or coalesce((cfg #>> '{payment,qrisAuto}')::boolean, false) is not true then
    return jsonb_build_object('error', 'disabled');
  end if;
  select value into pkg
    from jsonb_array_elements(case when jsonb_typeof(cfg -> 'packages') = 'array' then cfg -> 'packages' else '[]'::jsonb end)
    where value ->> 'id' = p_package_id and (value ->> 'active')::boolean
    limit 1;
  price := floor((pkg ->> 'price')::numeric);
  if pkg is null or price is null or price <= 0 then
    return jsonb_build_object('error', 'no-package');
  end if;
  -- Rem darurat: satu tablet tidak bisa membuat QR tanpa henti.
  if (select count(*) from payments where device_id = d.id and created_at > now() - interval '10 minutes') >= 30 then
    return jsonb_build_object('error', 'too-many');
  end if;
  if f.wallet_enabled then
    select * into fee from wallet_fees();
    cut_doku := fee.doku_fee;
    -- Biaya platform tidak pernah membuat bagian franchise lebih kecil daripada yang tersisa setelah biaya DOKU.
    cut_platform := least(fee.platform_fee, greatest(price - fee.doku_fee, 0));
  end if;
  insert into payments (franchise_id, device_id, device_name, package_id, package_name, amount, partner_ref, wallet, fee_doku, fee_platform)
  values (d.franchise_id, d.id, d.name, p_package_id, left(pkg ->> 'name', 80), price,
          'FS' || to_char(now() at time zone 'Asia/Jakarta', 'YYMMDDHH24MISS') || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
          f.wallet_enabled, cut_doku, cut_platform)
  returning * into p;
  -- 'wallet' menentukan akun DOKU yang membuat QR-nya: akun platform (titip saldo) atau akun franchise sendiri.
  return jsonb_build_object('id', p.id, 'amount', p.amount, 'partner_ref', p.partner_ref, 'franchise_id', p.franchise_id,
                            'device_name', p.device_name, 'package_name', p.package_name, 'wallet', p.wallet);
end;
$$;

-- Menyimpan QR yang diberikan penyedia pembayaran.
create or replace function public.payment_attach(p_id uuid, p_provider_ref text, p_qr text, p_expires timestamptz, p_detail jsonb)
returns void
language sql security definer set search_path = public
as $$
  update payments
    set provider_ref = p_provider_ref, qr_content = p_qr, expires_at = p_expires, detail = coalesce(p_detail, '{}'::jsonb)
    where id = p_id and status = 'pending';
$$;

-- Keadaan satu tagihan, hanya untuk tablet yang membuatnya.
create or replace function public.payment_get(p_token text, p_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  p payments;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  select * into p from payments where id = p_id and device_id = d.id;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('id', p.id, 'status', p.status, 'amount', p.amount, 'partner_ref', p.partner_ref, 'franchise_id', p.franchise_id,
                            'provider_ref', p.provider_ref, 'expires_at', p.expires_at, 'created_at', p.created_at, 'wallet', p.wallet);
end;
$$;

-- Menutup tagihan yang masih menunggu: lunas, kedaluwarsa, atau gagal. Tagihan yang sudah
-- ditutup tidak berubah lagi, kecuali kedaluwarsa/gagal yang ternyata lunas (uang tetap dicatat).
create or replace function public.payment_settle(p_id uuid, p_status text, p_detail jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  result text;
begin
  if p_status not in ('paid', 'expired', 'failed') then
    raise exception 'status tidak dikenal: %', p_status;
  end if;
  update payments
    set status = p_status,
        paid_at = case when p_status = 'paid' then now() else paid_at end,
        detail = detail || coalesce(p_detail, '{}'::jsonb)
    where id = p_id and (status = 'pending' or (p_status = 'paid' and status in ('expired', 'failed')))
    returning status into result;
  if result is null then
    select status into result from payments where id = p_id;
  end if;
  return result;
end;
$$;

-- Franchise pemilik sebuah tagihan, dicari lewat nomor referensi kita. Masih ada untuk Edge Function versi
-- sebelum payment_account; versi sekarang tidak memanggilnya.
create or replace function public.payment_franchise(p_partner_ref text)
returns uuid
language sql stable security definer set search_path = public
as $$
  select franchise_id from payments where partner_ref = p_partner_ref;
$$;

-- Franchise pemilik sebuah tagihan dan akun DOKU yang membuat QR-nya (wallet = akun platform), dicari lewat
-- nomor referensi kita. Dipakai untuk memilih kunci yang memeriksa tanda tangan pemberitahuan dari DOKU.
create or replace function public.payment_account(p_partner_ref text)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select jsonb_build_object('franchise_id', franchise_id, 'wallet', wallet) from payments where partner_ref = p_partner_ref),
    -- Paket langganan booth selalu dibayar ke akun DOKU platform, seperti titip saldo.
    (select jsonb_build_object('franchise_id', franchise_id, 'wallet', true, 'subscription', true) from sub_orders where invoice_no = p_partner_ref)
  );
$$;

-- Menutup tagihan berdasarkan nomor referensi kita, untuk pemberitahuan dari penyedia pembayaran.
-- Nominal harus sama dengan tagihannya; pemberitahuan dengan nominal lain diabaikan.
create or replace function public.payment_settle_by_ref(p_partner_ref text, p_amount int, p_detail jsonb)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  p payments;
begin
  select * into p from payments where partner_ref = p_partner_ref;
  if not found or p.amount is distinct from p_amount then
    return null;
  end if;
  return payment_settle(p.id, 'paid', p_detail);
end;
$$;

-- Tagihan milik satu tablet yang masih menunggu padahal waktunya sudah habis (atau QR-nya tidak
-- pernah jadi), supaya bisa diselesaikan: dibayar belakangan, atau ditutup sebagai tidak dibayar.
create or replace function public.payment_stale(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  return jsonb_build_object('franchise_id', d.franchise_id, 'payments', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'status', p.status, 'partner_ref', p.partner_ref, 'wallet', p.wallet,
                                        'provider_ref', p.provider_ref, 'expires_at', p.expires_at, 'created_at', p.created_at)
                     order by p.created_at)
    from (
      select * from payments
      where device_id = d.id and status = 'pending'
        and coalesce(expires_at, created_at + interval '1 minute') < now() - interval '15 seconds'
      order by created_at
      limit 10
    ) p
  ), '[]'::jsonb));
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'payment_begin(text, text)', 'payment_attach(uuid, text, text, timestamptz, jsonb)', 'payment_get(text, uuid)',
    'payment_settle(uuid, text, jsonb)', 'payment_franchise(text)', 'payment_account(text)', 'payment_settle_by_ref(text, int, jsonb)',
    'payment_stale(text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- hasil foto (hanya untuk Edge Functions)

-- Mendaftarkan kode hasil foto untuk tablet ini sebelum berkasnya diunggah. Kode yang sudah
-- dipakai tablet lain ditolak. Masa simpan 7 hari dihitung sejak pendaftaran pertama; samakan dengan
-- aturan hapus otomatis di bucket R2 dan SHARE_DAYS di src/lib/cloud/shared.ts.
create or replace function public.share_claim(p_token text, p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  s shares;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  if coalesce(p_code, '') !~ '^[a-z0-9]{12}$' then
    return jsonb_build_object('error', 'bad-code');
  end if;
  -- Rem darurat: satu tablet tidak bisa mendaftarkan kode tanpa henti.
  if not exists (select 1 from shares where code = p_code)
     and (select count(*) from shares where device_id = d.id and created_at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('error', 'too-many');
  end if;
  insert into shares (code, franchise_id, device_id, device_name, expires_at)
  values (p_code, d.franchise_id, d.id, d.name, now() + interval '7 days')
  on conflict (code) do nothing;
  select * into s from shares where code = p_code;
  if s.device_id is distinct from d.id then
    return jsonb_build_object('error', 'taken');
  end if;
  if s.expires_at < now() then
    return jsonb_build_object('error', 'expired');
  end if;
  return jsonb_build_object('ok', true, 'expires_at', s.expires_at);
end;
$$;

-- Mencatat satu berkas yang sudah terunggah.
create or replace function public.share_add_file(p_token text, p_code text, p_kind text, p_file jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
begin
  select * into d from devices where token_hash = token_hash(p_token) and active;
  if not found then
    return jsonb_build_object('error', 'unpaired');
  end if;
  update shares set files = files || jsonb_build_object(p_kind, p_file)
    where code = p_code and device_id = d.id;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Hasil foto untuk halaman unduh tamu dan dashboard, masing-masing dengan nama dan warna outlet
-- franchise-nya, ditambah pengaturan platform (nama, watermark).
create or replace function public.share_lookup(p_codes text[])
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'platform', (select config from platform where id = 1),
    -- Contoh tiap gaya AI untuk tombol gaya; foto contohnya sendiri tidak ikut.
    'ai_examples', (select coalesce(jsonb_object_agg(style, url), '{}'::jsonb) from ai_examples where style <> 'sample'),
    'shares', coalesce((
      select jsonb_agg(jsonb_build_object('code', s.code, 'files', s.files, 'created_at', s.created_at,
                                          'expires_at', s.expires_at, 'device_name', s.device_name,
                                          'brand', (select f.config -> 'brand' from franchises f where f.id = s.franchise_id),
                                          -- Edit foto AI: percobaan yang gagal, dan apakah satu sedang dikerjakan.
                                          'ai', jsonb_build_object(
                                            'on', coalesce((select f.ai_enabled from franchises f where f.id = s.franchise_id), false),
                                            'failed', (select count(*) from ai_edits e where e.code = s.code
                                                        and (e.status = 'failed' or (e.status = 'pending' and e.created_at <= now() - interval '3 minutes'))),
                                            'busy', exists (select 1 from ai_edits e where e.code = s.code
                                                             and e.status = 'pending' and e.created_at > now() - interval '3 minutes'))))
      from shares s
      where s.code = any (p_codes[1:60])
    ), '[]'::jsonb)
  );
$$;

revoke execute on function public.share_claim(text, text) from public, anon, authenticated;
revoke execute on function public.share_add_file(text, text, text, jsonb) from public, anon, authenticated;
revoke execute on function public.share_lookup(text[]) from public, anon, authenticated;
grant execute on function public.share_claim(text, text) to service_role;
grant execute on function public.share_add_file(text, text, text, jsonb) to service_role;
grant execute on function public.share_lookup(text[]) to service_role;

-- ---------------------------------------------------------------- edit foto AI

-- Membuka satu percobaan edit foto AI untuk sebuah sesi, kalau masih boleh. Dipanggil Edge Function share-ai
-- sebelum fotonya dikirim ke layanan AI, supaya jatah dan batas biaya dijaga di satu tempat:
--   off       franchise sesi ini tidak punya fitur ini (superadmin menyalakannya per franchise)
--   used      sesi ini sudah punya hasil AI (jatahnya satu)
--   busy      percobaan lain untuk sesi ini masih berjalan
--   tries     sudah tiga kali gagal
--   limit     franchise ini sudah mencapai batas bulanannya
create or replace function public.share_ai_begin(p_code text, p_style text, p_photo text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  s shares;
  f franchises;
  month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta';
  new_id uuid;
begin
  -- Baris sesi dikunci, supaya dua ketukan bersamaan tidak sama-sama lolos.
  select * into s from shares where code = p_code for update;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  if s.expires_at < now() then
    return jsonb_build_object('error', 'expired');
  end if;
  select * into f from franchises where id = s.franchise_id;
  if not coalesce(f.ai_enabled, false) then
    return jsonb_build_object('error', 'off');
  end if;
  if s.files ? 'ai' or exists (select 1 from ai_edits where code = p_code and status = 'done') then
    return jsonb_build_object('error', 'used');
  end if;
  if coalesce(p_photo, '') !~ '^p[1-6]$' or not (s.files ? p_photo) then
    return jsonb_build_object('error', 'no-photo');
  end if;
  if exists (select 1 from ai_edits where code = p_code and status = 'pending' and created_at > now() - interval '3 minutes') then
    return jsonb_build_object('error', 'busy');
  end if;
  if (select count(*) from ai_edits where code = p_code and status <> 'done') >= 3 then
    return jsonb_build_object('error', 'tries');
  end if;
  if (select count(*) from ai_edits
       where franchise_id = s.franchise_id and created_at >= month_start
         and (status = 'done' or (status = 'pending' and created_at > now() - interval '3 minutes'))) >= f.ai_monthly_limit then
    return jsonb_build_object('error', 'limit');
  end if;
  insert into ai_edits (code, franchise_id, style, photo)
  values (p_code, s.franchise_id, left(coalesce(p_style, ''), 40), p_photo)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id, 'key', s.files -> p_photo ->> 'key', 'type', s.files -> p_photo ->> 'type');
end;
$$;

-- Menutup percobaan itu: berhasil (berkas hasilnya dicatat di sesi) atau gagal (dengan alasannya).
create or replace function public.share_ai_finish(p_id uuid, p_ok boolean, p_file jsonb default null, p_detail text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  e ai_edits;
begin
  update ai_edits
    set status = case when p_ok then 'done' else 'failed' end, finished_at = now(), detail = left(p_detail, 500)
    where id = p_id and status = 'pending'
    returning * into e;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  if p_ok then
    update shares set files = files || jsonb_build_object('ai', coalesce(p_file, '{}'::jsonb) || jsonb_build_object('style', e.style))
      where code = e.code;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Pemakaian edit foto AI bulan ini, untuk pemilik platform: jumlah seluruhnya dan per franchise.
create or replace function public.ai_usage()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta';
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object(
    'done', (select count(*) from ai_edits where status = 'done' and created_at >= month_start),
    'failed', (select count(*) from ai_edits where status = 'failed' and created_at >= month_start),
    'last_error', (select detail from ai_edits where status = 'failed' and detail is not null order by created_at desc limit 1),
    'franchises', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'done', u.done) order by u.done desc, f.name)
      from (select franchise_id, count(*) as done from ai_edits
             where status = 'done' and created_at >= month_start group by franchise_id) u
      join franchises f on f.id = u.franchise_id
    ), '[]'::jsonb)
  );
end;
$$;

-- Superadmin menyalakan atau mematikan edit foto AI untuk satu franchise, dan menyetel batas bulanannya.
create or replace function public.admin_franchise_ai(p_franchise uuid, p_enabled boolean, p_limit int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_enabled is null or p_limit is null or p_limit < 0 or p_limit > 100000 then
    return jsonb_build_object('error', 'bad-request');
  end if;
  update franchises set ai_enabled = p_enabled, ai_monthly_limit = p_limit where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.admin_franchise_ai(uuid, boolean, int) from public, anon;
grant execute on function public.admin_franchise_ai(uuid, boolean, int) to authenticated;

-- Superadmin menampilkan atau menyembunyikan baris merek platform di struk satu franchise.
create or replace function public.admin_franchise_receipt_line(p_franchise uuid, p_shown boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_shown is null then
    return jsonb_build_object('error', 'bad-request');
  end if;
  update franchises set receipt_line = p_shown where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.admin_franchise_receipt_line(uuid, boolean) from public, anon;
grant execute on function public.admin_franchise_receipt_line(uuid, boolean) to authenticated;
-- Menyimpan contoh satu gaya AI (atau foto contohnya, style 'sample'); dengan p_url null, menghapusnya.
-- Hanya superadmin. Filenya sudah diunggah dashboard ke bucket media.
create or replace function public.admin_ai_example_set(p_style text, p_url text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_style is null or p_style !~ '^[a-z0-9-]{1,40}$'
     or (p_url is not null and (p_url !~ '^(https://|http://(localhost|127\.0\.0\.1)[:/])' or length(p_url) > 600)) then
    return jsonb_build_object('error', 'bad-request');
  end if;
  if p_url is null then
    delete from ai_examples where style = p_style;
  else
    insert into ai_examples (style, url) values (p_style, p_url)
    on conflict (style) do update set url = excluded.url, updated_at = now();
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.admin_ai_example_set(text, text) from public, anon;
grant execute on function public.admin_ai_example_set(text, text) to authenticated;
revoke execute on function public.share_ai_begin(text, text, text) from public, anon, authenticated;
revoke execute on function public.share_ai_finish(uuid, boolean, jsonb, text) from public, anon, authenticated;
revoke execute on function public.ai_usage() from public, anon;
grant execute on function public.share_ai_begin(text, text, text) to service_role;
grant execute on function public.share_ai_finish(uuid, boolean, jsonb, text) to service_role;
grant execute on function public.ai_usage() to authenticated;

-- ---------------------------------------------------------------- file publik (Supabase Storage)
--
-- Satu bucket publik "media" untuk file yang boleh diambil siapa saja yang tahu alamatnya (nama filenya acak):
--   welcome/<id franchise>/<acak>.<ext>   latar layar sambutan tablet: gambar, GIF, atau video
--   ai-styles/<gaya>-<acak>.<ext>         contoh tiap gaya edit foto AI, dan foto contohnya ('sample')
-- Hasil foto tamu tidak pernah di sini: itu di bucket R2 yang privat, dengan tautan bertanda tangan.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 31457280,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Boleh menaruh, mengganti, atau membuang file bernama ini di bucket media: latar sambutan oleh yang boleh
-- mengubah franchise itu (can_access, jadi bukan admin grup atau akun keuangan); contoh gaya AI hanya superadmin.
create or replace function public.media_can_change(p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case
    when p_name ~ '^welcome/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$'
      then can_access(substring(p_name from 9 for 36)::uuid)
    when p_name ~ '^ai-styles/[A-Za-z0-9_-][A-Za-z0-9._-]{0,119}$' then is_superadmin()
    else false
  end;
$$;

-- Menaruh file baru: seperti di atas, dan satu franchise paling banyak 8 file latar sekaligus. Dashboard membuang file
-- yang tidak terpakai setiap kali pengaturan disimpan atau dibatalkan, jadi biasanya hanya ada satu atau dua.
-- Supabase Storage memeriksa batas ini sebelum tiap unggahan biasa, tetapi menulis baris file-nya sendiri tanpa
-- policy: unggahan yang sengaja memutar (tautan unggah bertanda tangan, atau banyak unggahan bersamaan) bisa
-- melewatinya. Jadi ini penjaga dari salah pakai, bukan kuota. File tiap franchise ada di foldernya sendiri
-- (welcome/<id franchise>/), dan superadmin bisa melihat serta menghapusnya di Supabase → Storage.
create or replace function public.media_can_add(p_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select media_can_change(p_name) and (
    p_name !~ '^welcome/'
    or (select count(*) from storage.objects o where o.bucket_id = 'media' and starts_with(o.name, left(p_name, 45))) < 8
  );
$$;

revoke execute on function public.media_can_change(text) from public, anon;
grant execute on function public.media_can_change(text) to authenticated;
revoke execute on function public.media_can_add(text) from public, anon;
grant execute on function public.media_can_add(text) to authenticated;

drop policy if exists media_read on storage.objects;
create policy media_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.media_can_change(name));
drop policy if exists media_insert on storage.objects;
create policy media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and public.media_can_add(name));
drop policy if exists media_update on storage.objects;
create policy media_update on storage.objects for update to authenticated
  using (bucket_id = 'media' and public.media_can_change(name))
  with check (bucket_id = 'media' and public.media_can_change(name));
drop policy if exists media_delete on storage.objects;
create policy media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.media_can_change(name));

-- ---------------------------------------------------------------- titip saldo

-- Tarif titip saldo dari Pengaturan platform: biaya DOKU per transaksi, biaya platform per transaksi, dan jarak
-- paling pendek antara dua pengajuan pencairan (hari).
create or replace function public.wallet_fees()
returns table (doku_fee int, platform_fee int, payout_days int)
language sql stable security definer set search_path = public
as $$
  select
    case when (config #>> '{wallet,dokuFee}') ~ '^[0-9]{1,6}$' then (config #>> '{wallet,dokuFee}')::int else 500 end,
    case when (config #>> '{wallet,platformFee}') ~ '^[0-9]{1,6}$' then (config #>> '{wallet,platformFee}')::int else 200 end,
    case when (config #>> '{wallet,payoutDays}') ~ '^[0-9]{1,3}$' then (config #>> '{wallet,payoutDays}')::int else 7 end
  from platform where id = 1;
$$;

-- Saldo yang bisa dicairkan: bersih dari semua QRIS lunas lewat platform, dikurangi pencairan yang sudah dibayar
-- atau sedang diajukan. Pencairan yang ditolak tidak mengurangi.
create or replace function public.wallet_available(p_franchise uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select coalesce((select sum(amount - fee_doku - fee_platform) from payments
                    where franchise_id = p_franchise and wallet and status = 'paid'), 0)
       - coalesce((select sum(amount) from payouts
                    where franchise_id = p_franchise and status in ('requested', 'paid')), 0);
$$;

-- Ringkasan dompet satu franchise, untuk admin franchise itu, superadmin, dan admin grup yang memantaunya.
create or replace function public.wallet_summary(p_franchise uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  f franchises;
  fee record;
  last_at timestamptz;
begin
  if not can_view(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into f from franchises where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  select * into fee from wallet_fees();
  -- Pengajuan yang ditolak tidak dihitung sebagai giliran yang sudah dipakai.
  select max(requested_at) into last_at from payouts where franchise_id = p_franchise and status <> 'rejected';
  return jsonb_build_object(
    'enabled', f.wallet_enabled, 'blocked', f.wallet_blocked, 'agreed_at', f.wallet_agreed_at,
    'doku_fee', fee.doku_fee, 'platform_fee', fee.platform_fee, 'payout_days', fee.payout_days,
    'transactions', (select count(*) from payments where franchise_id = p_franchise and wallet and status = 'paid'),
    'gross', coalesce((select sum(amount) from payments where franchise_id = p_franchise and wallet and status = 'paid'), 0),
    'fees_doku', coalesce((select sum(fee_doku) from payments where franchise_id = p_franchise and wallet and status = 'paid'), 0),
    'fees_platform', coalesce((select sum(fee_platform) from payments where franchise_id = p_franchise and wallet and status = 'paid'), 0),
    'paid_out', coalesce((select sum(amount) from payouts where franchise_id = p_franchise and status = 'paid'), 0),
    'pending', coalesce((select sum(amount) from payouts where franchise_id = p_franchise and status = 'requested'), 0),
    'available', wallet_available(p_franchise),
    'next_request_at', case when last_at is null then null else last_at + make_interval(days => fee.payout_days) end,
    'bank', (select jsonb_build_object('bank', b.bank, 'account_no', b.account_no, 'holder', b.holder) from wallet_banks b where b.franchise_id = p_franchise)
  );
end;
$$;

-- Admin franchise mengisi atau mengganti rekening tujuan pencairannya.
create or replace function public.wallet_save_bank(p_franchise uuid, p_bank text, p_account_no text, p_holder text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not can_access(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if length(trim(coalesce(p_bank, ''))) not between 2 and 40
     or coalesce(trim(p_account_no), '') !~ '^[0-9][0-9 .-]{3,28}[0-9]$'
     or length(trim(coalesce(p_holder, ''))) not between 2 and 80 then
    return jsonb_build_object('error', 'bad-request');
  end if;
  insert into wallet_banks (franchise_id, bank, account_no, holder, updated_at)
  values (p_franchise, trim(p_bank), trim(p_account_no), trim(p_holder), now())
  on conflict (franchise_id) do update set bank = excluded.bank, account_no = excluded.account_no, holder = excluded.holder, updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- Admin franchise mengajukan pencairan. Satu pengajuan pada satu waktu, paling sering sekali tiap payout_days hari,
-- dan tidak lebih dari saldo yang tersedia.
--   no-bank    rekening tujuan belum diisi
--   pending    masih ada pengajuan yang belum ditransfer
--   too-soon   belum waktunya (lihat next_request_at)
--   amount     jumlahnya nol, atau lebih dari saldo
create or replace function public.wallet_request(p_franchise uuid, p_amount int)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  f franchises;
  b wallet_banks;
  fee record;
  last_at timestamptz;
  available bigint;
  new_id uuid;
begin
  if not can_access(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  -- Baris franchise dikunci, supaya dua pengajuan bersamaan tidak sama-sama lolos.
  select * into f from franchises where id = p_franchise for update;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  select * into b from wallet_banks where franchise_id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'no-bank');
  end if;
  if exists (select 1 from payouts where franchise_id = p_franchise and status = 'requested') then
    return jsonb_build_object('error', 'pending');
  end if;
  select * into fee from wallet_fees();
  select max(requested_at) into last_at from payouts where franchise_id = p_franchise and status <> 'rejected';
  if last_at is not null and last_at + make_interval(days => fee.payout_days) > now() then
    return jsonb_build_object('error', 'too-soon', 'next_request_at', last_at + make_interval(days => fee.payout_days));
  end if;
  available := wallet_available(p_franchise);
  if p_amount is null or p_amount <= 0 or p_amount > available then
    return jsonb_build_object('error', 'amount', 'available', available);
  end if;
  insert into payouts (franchise_id, amount, bank, requested_by)
  values (p_franchise, p_amount, jsonb_build_object('bank', b.bank, 'account_no', b.account_no, 'holder', b.holder), auth.uid())
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
end;
$$;

-- Untuk superadmin dan akun keuangan: pengajuan pencairan (yang menunggu lebih dulu), saldo tiap franchise titip
-- saldo, dan pendapatan biaya platform.
create or replace function public.admin_payouts()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not (is_superadmin() or is_finance()) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object(
    'requests', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.open desc, x.requested_at desc)
      from (
        select p.id, p.franchise_id, f.name as franchise, p.amount, p.status, p.bank, p.requested_at, p.settled_at, p.note,
               (select u.email from auth.users u where u.id = p.settled_by) as settled_by,
               (p.status = 'requested') as open
        from payouts p join franchises f on f.id = p.franchise_id
        order by (p.status = 'requested') desc, p.requested_at desc
        limit 200
      ) x
    ), '[]'::jsonb),
    'wallets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'enabled', f.wallet_enabled, 'blocked', f.wallet_blocked,
        'available', wallet_available(f.id),
        'pending', coalesce((select sum(amount) from payouts where franchise_id = f.id and status = 'requested'), 0),
        'paid_out', coalesce((select sum(amount) from payouts where franchise_id = f.id and status = 'paid'), 0)
      ) order by f.name)
      from franchises f
      where f.wallet_enabled or exists (select 1 from payments p where p.franchise_id = f.id and p.wallet)
    ), '[]'::jsonb),
    'platform_fees', coalesce((select sum(fee_platform) from payments where wallet and status = 'paid'), 0),
    'doku_fees', coalesce((select sum(fee_doku) from payments where wallet and status = 'paid'), 0),
    'held', coalesce((select sum(amount - fee_doku - fee_platform) from payments where wallet and status = 'paid'), 0)
          - coalesce((select sum(amount) from payouts where status = 'paid'), 0)
  );
end;
$$;

-- Superadmin atau akun keuangan menandai satu pengajuan: sudah ditransfer, atau ditolak (saldonya kembali tersedia).
create or replace function public.admin_payout_settle(p_id uuid, p_paid boolean, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not (is_superadmin() or is_finance()) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_paid is null then
    return jsonb_build_object('error', 'bad-request');
  end if;
  update payouts
    set status = case when p_paid then 'paid' else 'rejected' end, settled_at = now(), settled_by = auth.uid(),
        note = nullif(left(trim(coalesce(p_note, '')), 200), '')
    where id = p_id and status = 'requested';
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Admin franchise memilih sendiri memakai titip saldo, atau berhenti memakainya. Memilihnya berarti menyetujui
-- biaya yang ditampilkan saat itu; kapan dan oleh siapa dicatat. Saldo yang sudah terkumpul tidak berubah.
--   blocked   platform menghentikan titip saldo untuk franchise ini
create or replace function public.wallet_choose(p_franchise uuid, p_on boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  f franchises;
begin
  if not can_access(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_on is null then
    return jsonb_build_object('error', 'bad-request');
  end if;
  select * into f from franchises where id = p_franchise for update;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  if p_on and f.wallet_blocked then
    return jsonb_build_object('error', 'blocked');
  end if;
  if p_on and not f.wallet_enabled then
    update franchises set wallet_enabled = true, wallet_agreed_at = now(), wallet_agreed_by = auth.uid() where id = p_franchise;
  elsif not p_on and f.wallet_enabled then
    update franchises set wallet_enabled = false where id = p_franchise;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Superadmin mengizinkan atau menghentikan titip saldo untuk satu franchise. Menghentikan juga mematikannya;
-- QR yang sudah dibuat tetap diselesaikan lewat akun platform, dan saldo yang terkumpul tetap bisa dicairkan.
-- Mengizinkan lagi tidak menyalakannya: franchise memilihnya sendiri.
create or replace function public.admin_franchise_wallet_allow(p_franchise uuid, p_allowed boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_allowed is null then
    return jsonb_build_object('error', 'bad-request');
  end if;
  update franchises set wallet_blocked = not p_allowed, wallet_enabled = wallet_enabled and p_allowed where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Sebelumnya superadmin yang menyalakan titip saldo; sekarang franchise memilih sendiri.
drop function if exists public.admin_franchise_wallet(uuid, boolean);

-- Akun keuangan yang ada, dengan emailnya. Hanya superadmin yang melihat dan mengaturnya.
create or replace function public.admin_finance()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return jsonb_build_object('users', coalesce((
    select jsonb_agg(jsonb_build_object('user_id', x.user_id, 'email', u.email, 'created_at', x.created_at,
                                        'last_sign_in_at', u.last_sign_in_at, 'must_change_password', x.must_change_password)
                     order by x.created_at)
    from finance_users x join auth.users u on u.id = x.user_id
  ), '[]'::jsonb));
end;
$$;

revoke execute on function public.admin_finance() from public, anon;
grant execute on function public.admin_finance() to authenticated;
revoke execute on function public.wallet_fees() from public, anon, authenticated;
revoke execute on function public.wallet_available(uuid) from public, anon, authenticated;
revoke execute on function public.wallet_summary(uuid) from public, anon;
revoke execute on function public.wallet_save_bank(uuid, text, text, text) from public, anon;
revoke execute on function public.wallet_request(uuid, int) from public, anon;
revoke execute on function public.admin_payouts() from public, anon;
revoke execute on function public.admin_payout_settle(uuid, boolean, text) from public, anon;
revoke execute on function public.wallet_choose(uuid, boolean) from public, anon;
revoke execute on function public.admin_franchise_wallet_allow(uuid, boolean) from public, anon;
grant execute on function public.wallet_fees() to service_role;
grant execute on function public.wallet_available(uuid) to service_role;
grant execute on function public.wallet_summary(uuid) to authenticated;
grant execute on function public.wallet_save_bank(uuid, text, text, text) to authenticated;
grant execute on function public.wallet_request(uuid, int) to authenticated;
grant execute on function public.admin_payouts() to authenticated;
grant execute on function public.admin_payout_settle(uuid, boolean, text) to authenticated;
grant execute on function public.wallet_choose(uuid, boolean) to authenticated;
grant execute on function public.admin_franchise_wallet_allow(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- paket langganan per booth
--
-- Franchise dengan per_booth menyala tidak memakai tanggal langganan franchise: tiap booth berjalan selama
-- paketnya sendiri berlaku. Admin franchise memilih paket di menu Booth Saya, membayarnya dengan QRIS ke
-- akun DOKU platform, dan begitu lunas booth itu langsung aktif. Harga selalu dihitung di sini, tidak
-- pernah diambil dari dashboard.

-- Daftar paket sebelum superadmin mengubahnya di Pengaturan platform.
create or replace function public.sub_default_plans()
returns jsonb
language sql immutable
as $$
  select '[
    {"id": "harian",   "name": "Harian",   "days": 1,   "normal": 15000,  "promo": 10000,  "active": true},
    {"id": "mingguan", "name": "Mingguan", "days": 7,   "normal": 30000,  "promo": 25000,  "active": true},
    {"id": "1-bulan",  "name": "1 Bulan",  "days": 30,  "normal": 50000,  "promo": 45000,  "active": true},
    {"id": "3-bulan",  "name": "3 Bulan",  "days": 90,  "normal": 135000, "promo": 120000, "active": true},
    {"id": "6-bulan",  "name": "6 Bulan",  "days": 180, "normal": 250000, "promo": 225000, "active": true},
    {"id": "12-bulan", "name": "12 Bulan", "days": 365, "normal": 450000, "promo": 425000, "active": true}
  ]'::jsonb;
$$;

-- Daftar paket seperti tersimpan (dengan harga promo dan yang dimatikan), dan sampai kapan promonya.
-- promo_until kosong = harga promo berlaku tanpa batas waktu.
create or replace function public.sub_saved_plans()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select case
    when jsonb_typeof(subscription -> 'plans') = 'array' then jsonb_build_object(
      'plans', subscription -> 'plans',
      'promo_until', case when (subscription ->> 'promoUntil') ~ '^\d{4}-\d{2}-\d{2}$' then subscription ->> 'promoUntil' end)
    else jsonb_build_object('plans', sub_default_plans(), 'promo_until', '2027-02-28')
  end
  from platform where id = 1;
$$;

-- Paket yang bisa dibeli sekarang, dengan harga yang berlaku hari ini: harga promo selama promonya belum
-- lewat, harga normal sesudahnya.
create or replace function public.sub_plans()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  saved jsonb := sub_saved_plans();
  promo_until date := (saved ->> 'promo_until')::date;
  promo_on boolean := promo_until is null or (now() at time zone 'Asia/Jakarta')::date <= promo_until;
  list jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', p ->> 'id', 'name', p ->> 'name', 'days', (p ->> 'days')::int, 'normal', (p ->> 'normal')::int,
      'price', case when promo_on and (p ->> 'promo') ~ '^\d+$' and (p ->> 'promo')::int between 1 and (p ->> 'normal')::int - 1
                    then (p ->> 'promo')::int else (p ->> 'normal')::int end
    ) order by (p ->> 'days')::int, (p ->> 'normal')::int), '[]'::jsonb)
    into list
    from jsonb_array_elements(saved -> 'plans') p
    where coalesce((p ->> 'active')::boolean, true);
  return jsonb_build_object(
    'plans', list,
    -- Ada paket yang sedang lebih murah daripada harga normalnya, dan sampai kapan.
    'promo', exists (select 1 from jsonb_array_elements(list) p where (p ->> 'price')::int < (p ->> 'normal')::int),
    'promo_until', promo_until
  );
end;
$$;

create or replace function public.admin_sub_plans()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  return sub_saved_plans();
end;
$$;

-- Menyimpan daftar paket. p_plans: [{ id, name, days, normal, promo (boleh null), active }].
create or replace function public.admin_save_sub_plans(p_plans jsonb, p_promo_until date)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  p jsonb;
  clean jsonb := '[]'::jsonb;
  seen text[] := '{}';
  pid text;
  normal int;
  promo int;
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans) > 12 then
    return jsonb_build_object('error', 'bad-request');
  end if;
  for p in select value from jsonb_array_elements(p_plans) loop
    pid := lower(trim(coalesce(p ->> 'id', '')));
    if pid !~ '^[a-z0-9][a-z0-9-]{0,23}$' or pid = any (seen)
       or length(trim(coalesce(p ->> 'name', ''))) not between 1 and 24
       or coalesce(p ->> 'days', '') !~ '^\d{1,4}$' or (p ->> 'days')::int not between 1 and 3660
       or coalesce(p ->> 'normal', '') !~ '^\d{4,9}$'
       or ((p ->> 'promo') is not null and (p ->> 'promo') !~ '^\d{4,9}$') then
      return jsonb_build_object('error', 'bad-request');
    end if;
    normal := (p ->> 'normal')::int;
    promo := (p ->> 'promo')::int;
    -- Harga promo yang tidak lebih murah daripada harga normal bukan promo.
    if promo is not null and promo >= normal then
      promo := null;
    end if;
    seen := seen || pid;
    clean := clean || jsonb_build_object('id', pid, 'name', trim(p ->> 'name'), 'days', (p ->> 'days')::int, 'normal', normal,
                                         'promo', promo, 'active', coalesce((p ->> 'active')::boolean, true));
  end loop;
  update platform set subscription = jsonb_build_object('plans', clean, 'promoUntil', p_promo_until) where id = 1;
  return jsonb_build_object('ok', true);
end;
$$;

-- Menyalakan atau mematikan paket per booth untuk satu franchise. Saat dinyalakan, booth yang belum punya
-- paket berhenti menerima tamu sampai paketnya dibeli.
create or replace function public.admin_franchise_per_booth(p_franchise uuid, p_on boolean)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not is_superadmin() then
    return jsonb_build_object('error', 'forbidden');
  end if;
  if p_on is null then
    return jsonb_build_object('error', 'bad-request');
  end if;
  update franchises set per_booth = p_on where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Untuk menu Booth Saya: apakah franchise ini memakai paket per booth, dan sampai kapan paket tiap booth.
create or replace function public.sub_overview(p_franchise uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  f franchises;
begin
  if not can_view(p_franchise) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into f from franchises where id = p_franchise;
  if not found then
    return jsonb_build_object('error', 'not-found');
  end if;
  return jsonb_build_object(
    'per_booth', f.per_booth,
    'now', now(),
    'until', coalesce((select jsonb_object_agg(d.id, d.sub_until) from devices d where d.franchise_id = f.id), '{}'::jsonb),
    -- Booth yang QRIS paketnya sudah dibuat tetapi belum ada kabarnya: dashboard menanyakannya lagi, supaya
    -- pembayaran yang kabarnya tidak sampai tetap mengaktifkan paketnya.
    'open', coalesce((select jsonb_agg(distinct so.device_id) from sub_orders so
      where so.franchise_id = f.id and so.device_id is not null and so.status = 'pending'
        and so.provider_ref is not null and so.expires_at > now() - interval '1 day'), '[]'::jsonb)
  );
end;
$$;

-- Satu pesanan seperti dashboard dan Edge Function melihatnya. Kode QR-nya hanya ikut selama masih menunggu.
create or replace function public.sub_order_json(o public.sub_orders)
returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'id', o.id, 'invoice_no', o.invoice_no, 'franchise_id', o.franchise_id, 'device_id', o.device_id,
    'device_name', o.device_name, 'device_code', o.device_code,
    'plan_id', o.plan_id, 'plan_name', o.plan_name, 'days', o.days, 'normal', o.normal_price, 'amount', o.amount,
    'status', o.status, 'provider_ref', o.provider_ref, 'qr', case when o.status = 'pending' then o.qr_content end,
    'expires_at', o.expires_at, 'paid_at', o.paid_at, 'until', o.until_after, 'created_at', o.created_at, 'now', now()
  );
$$;

-- Membuka pesanan untuk satu booth dan satu paket. Dipanggil admin franchise (atau superadmin) dari menu
-- Booth Saya; QR-nya baru dibuat saat ia melanjutkan ke pembayaran (Edge Function subscription).
create or replace function public.sub_begin(p_device uuid, p_plan text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  d devices;
  f franchises;
  plan jsonb;
  o sub_orders;
begin
  select * into d from devices where id = p_device;
  if not found or not can_access(d.franchise_id) then
    return jsonb_build_object('error', 'forbidden');
  end if;
  select * into f from franchises where id = d.franchise_id;
  if not f.active then
    return jsonb_build_object('error', 'suspended');
  end if;
  if not f.per_booth then
    return jsonb_build_object('error', 'not-per-booth');
  end if;
  select value into plan from jsonb_array_elements(sub_plans() -> 'plans') where value ->> 'id' = p_plan limit 1;
  if plan is null then
    return jsonb_build_object('error', 'no-plan');
  end if;
  -- Rem darurat: satu franchise tidak bisa membuat pesanan tanpa henti.
  if (select count(*) from sub_orders where franchise_id = f.id and created_at > now() - interval '10 minutes') >= 20 then
    return jsonb_build_object('error', 'too-many');
  end if;
  insert into sub_orders (franchise_id, device_id, device_name, device_code, plan_id, plan_name, days, normal_price, amount,
                          invoice_no, expires_at, created_by)
  values (f.id, d.id, d.name, d.code, plan ->> 'id', plan ->> 'name', (plan ->> 'days')::int, (plan ->> 'normal')::int, (plan ->> 'price')::int,
          'HS' || to_char(now() at time zone 'Asia/Jakarta', 'YYMMDD') || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
          now() + interval '60 minutes', auth.uid())
  returning * into o;
  return sub_order_json(o);
end;
$$;

-- Yang berikut hanya untuk Edge Function subscription dan doku-notify (service role). p_user: akun yang
-- memanggil Edge Function itu, sudah diperiksa di sana; di sini diperiksa apakah franchise itu miliknya.

create or replace function public.sub_order_get(p_user uuid, p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o sub_orders;
begin
  select * into o from sub_orders where id = p_id;
  if not found or not svc_can_access(p_user, o.franchise_id) then
    return jsonb_build_object('error', 'not-found');
  end if;
  return sub_order_json(o);
end;
$$;

-- Pesanan terakhir sebuah booth yang QR-nya sudah dibuat dan belum selesai: supaya pembayaran yang sudah
-- berjalan bisa dilanjutkan (atau dicatat lunas) saat jendelanya dibuka lagi.
create or replace function public.sub_order_open(p_user uuid, p_device uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  o sub_orders;
begin
  select so.* into o from sub_orders so
    where so.device_id = p_device and so.status = 'pending' and so.provider_ref is not null
      and so.expires_at > now() - interval '1 day'
    order by so.created_at desc limit 1;
  if not found or not svc_can_access(p_user, o.franchise_id) then
    return null;
  end if;
  return sub_order_json(o);
end;
$$;

create or replace function public.sub_attach(p_id uuid, p_provider_ref text, p_qr text, p_detail jsonb)
returns void
language sql security definer set search_path = public
as $$
  update sub_orders
    set provider_ref = p_provider_ref, qr_content = p_qr, detail = detail || coalesce(p_detail, '{}'::jsonb)
    where id = p_id and status = 'pending';
$$;

-- Menutup pesanan: lunas, kedaluwarsa, atau gagal. Pesanan yang sudah ditutup tidak berubah lagi, kecuali
-- kedaluwarsa/gagal yang ternyata lunas (uangnya sudah masuk, jadi paketnya tetap diberikan). Paket booth
-- diperpanjang tepat sekali, di sini: dari akhir paket yang masih berjalan, atau dari sekarang.
create or replace function public.sub_settle(p_id uuid, p_status text, p_detail jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o sub_orders;
  until_now timestamptz;
begin
  if p_status not in ('paid', 'expired', 'failed') then
    raise exception 'status tidak dikenal: %', p_status;
  end if;
  update sub_orders
    set status = p_status,
        paid_at = case when p_status = 'paid' then now() else paid_at end,
        detail = detail || coalesce(p_detail, '{}'::jsonb)
    where id = p_id and (status = 'pending' or (p_status = 'paid' and status in ('expired', 'failed')))
    returning * into o;
  if found and p_status = 'paid' then
    update devices
      set sub_until = greatest(coalesce(sub_until, now()), now()) + make_interval(days => o.days)
      where id = o.device_id
      returning sub_until into until_now;
    update sub_orders set until_after = until_now where id = o.id returning * into o;
  end if;
  if o.id is null then
    select * into o from sub_orders where id = p_id;
  end if;
  return jsonb_build_object('status', o.status, 'until', o.until_after);
end;
$$;

-- Menutup pesanan berdasarkan nomor invoice, untuk pemberitahuan dari DOKU. Nominal harus sama.
create or replace function public.sub_settle_by_ref(p_invoice text, p_amount int, p_detail jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  o sub_orders;
begin
  select * into o from sub_orders where invoice_no = p_invoice;
  if not found or o.amount is distinct from p_amount then
    return null;
  end if;
  return sub_settle(o.id, 'paid', p_detail);
end;
$$;

do $$
declare
  fn text;
begin
  -- Dipanggil dari dashboard oleh akun yang sudah masuk; tiap fungsi memeriksa sendiri siapa pemanggilnya.
  foreach fn in array array[
    'sub_plans()', 'admin_sub_plans()', 'admin_save_sub_plans(jsonb, date)', 'admin_franchise_per_booth(uuid, boolean)',
    'sub_overview(uuid)', 'sub_begin(uuid, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
  -- Hanya untuk Edge Functions, atau hanya dipakai fungsi lain di sini.
  foreach fn in array array[
    'sub_order_get(uuid, uuid)', 'sub_order_open(uuid, uuid)', 'sub_attach(uuid, text, text, jsonb)',
    'sub_settle(uuid, text, jsonb)', 'sub_settle_by_ref(text, int, jsonb)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
  foreach fn in array array['sub_default_plans()', 'sub_saved_plans()', 'sub_order_json(public.sub_orders)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', fn);
  end loop;
end;
$$;

-- Pesanan paket: admin franchise membaca miliknya sendiri; ditulis hanya lewat fungsi di atas.
drop policy if exists tenant_read on public.sub_orders;
create policy tenant_read on public.sub_orders for select to authenticated
  using ((select public.is_superadmin()) or franchise_id = (select public.my_franchise()));
grant select (id, franchise_id, device_id, device_name, device_code, plan_id, plan_name, days, normal_price, amount, status,
              invoice_no, expires_at, paid_at, until_after, created_at) on public.sub_orders to authenticated;
