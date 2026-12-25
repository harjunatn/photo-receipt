import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';
import { SHARE_DAYS } from '../src/lib/cloud/shared';

/**
 * The database schema run in a real Postgres (PGlite), to check what matters most
 * with several franchises in one database: nobody sees or changes another's data.
 */

const SCHEMA = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
const RESET = readFileSync(new URL('../supabase/reset.sql', import.meta.url), 'utf8');

/** The last single-owner schema, from the repository's history; empty where that history is not available (a shallow clone). */
const OLD_SCHEMA = (() => {
  try {
    return execFileSync('git', ['show', '0f3b0c8:supabase/schema.sql'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return '';
  }
})();

// What Supabase provides around the schema: its roles, and the signed-in user's id.
const SUPABASE = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  -- encrypted_password: the hash Supabase Auth keeps of each password; here any text that changes with the password.
  create table auth.users (id uuid primary key, email text, last_sign_in_at timestamptz, encrypted_password text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated, service_role;
  -- Like Supabase's defaults: new functions are callable by every role unless revoked.
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  -- Supabase Storage, as far as the schema uses it: buckets, and files guarded by row-level security.
  create schema storage;
  create table storage.buckets (id text primary key, name text not null, public boolean not null default false,
                                file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id),
                                name text not null, owner uuid, created_at timestamptz not null default now(), metadata jsonb);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated, service_role;
  grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
  grant select on storage.buckets to anon, authenticated, service_role;
`;

const OWNER = '00000000-0000-0000-0000-00000000000a';
const ANI = '00000000-0000-0000-0000-00000000000b';
const BUDI = '00000000-0000-0000-0000-00000000000c';
const STRANGER = '00000000-0000-0000-0000-00000000000d';
const FINA = '00000000-0000-0000-0000-00000000000f';
const GINA = '00000000-0000-0000-0000-0000000000a1';

let db: PGlite;
let franchiseA = '';
let franchiseB = '';
let tokenA = '';
let tokenB = '';

type Row = Record<string, any>;

async function rows(sql: string, params: unknown[] = []): Promise<Row[]> {
  return (await db.query<Row>(sql, params)).rows;
}

async function one(sql: string, params: unknown[] = []): Promise<any> {
  return (await rows(sql, params))[0]?.r;
}

/** Runs queries the way a signed-in dashboard account would: as the authenticated role with that user id. */
async function asUser<T>(uid: string, work: () => Promise<T>): Promise<T> {
  await db.exec(`reset role; select set_config('test.uid', '${uid}', false); set role authenticated;`);
  try {
    return await work();
  } finally {
    await db.exec(`reset role; select set_config('test.uid', '', false);`);
  }
}

async function asRole<T>(role: 'anon' | 'service_role', work: () => Promise<T>): Promise<T> {
  await db.exec(`reset role; set role ${role};`);
  try {
    return await work();
  } finally {
    await db.exec('reset role;');
  }
}

/** What the dashboard does at first sign-in: the account sets a password of its own (Supabase Auth), then says so. */
async function setOwnPassword(uid: string): Promise<void> {
  await db.query(`update auth.users set encrypted_password = 'sidik-' || gen_random_uuid() where id = $1`, [uid]);
  await asUser(uid, () => db.exec('select password_changed()'));
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(SUPABASE);
  await db.exec(SCHEMA);
  await db.exec(`insert into auth.users (id, email, encrypted_password) values
    ('${OWNER}', 'pemilik@contoh.id', 'sidik-pemilik'), ('${ANI}', 'ani@contoh.id', 'sidik-awal-ani'),
    ('${BUDI}', 'budi@contoh.id', 'sidik-budi'), ('${STRANGER}', 'asing@contoh.id', 'sidik-asing');`);
  // The platform owner signs in first and becomes superadmin; then sets up two franchises with one admin each.
  await asUser(OWNER, async () => {
    expect((await one('select whoami() r')).superadmin).toBe(true);
    franchiseA = (await one(`select admin_save_franchise(null, 'Booth Ani', true, null, 'teman lama') r`)).id;
    franchiseB = (await one(`select admin_save_franchise(null, 'Booth Budi', true, null, null) r`)).id;
  });
  await asRole('service_role', async () => {
    expect((await one('select svc_member_add($1, $2, true) r', [ANI, franchiseA])).ok).toBe(true);
    expect((await one('select svc_member_add($1, $2, false) r', [BUDI, franchiseB])).ok).toBe(true);
  });
  // Ani was given her first password by the platform owner; at her first sign-in she sets her own.
  await asUser(ANI, async () => expect((await one('select whoami() r')).must_change_password).toBe(true));
  await setOwnPassword(ANI);
  await asUser(ANI, async () => {
    await db.query(`insert into devices (franchise_id, name) values ($1, 'Tablet Ani')`, [franchiseA]);
    await db.query(`insert into vouchers (franchise_id, code) values ($1, 'FOTO-SAMA1'), ($1, 'FOTO-ANI22')`, [franchiseA]);
    expect((await one(`select save_outlet($1, $2::jsonb) r`, [franchiseA, JSON.stringify({ brand: { title: 'Ani Snap', accent: '#aa0000' }, payment: { qris: true, qrisAuto: true }, packages: [{ id: 'satu', name: '1 lembar', price: 15000, active: true }] })])).ok).toBe(true);
  });
  await asUser(BUDI, async () => {
    await db.query(`insert into devices (franchise_id, name) values ($1, 'Tablet Budi')`, [franchiseB]);
    await db.query(`insert into vouchers (franchise_id, code) values ($1, 'FOTO-SAMA1')`, [franchiseB]);
    await one(`select save_outlet($1, $2::jsonb) r`, [franchiseB, JSON.stringify({ brand: { title: 'Budi Booth' }, payment: { qris: true, qrisAuto: true }, packages: [{ id: 'satu', name: '1 lembar', price: 20000, active: true }] })]);
  });
  // Each tablet is paired with the code and PIN the database made for its device.
  const pair = async (name: string) => {
    const [device] = await rows('select code, pin from devices where name = $1', [name]);
    expect(device.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(device.pin).toMatch(/^\d{6}$/);
    return (await one('select device_pair($1, $2) r', [device.code, device.pin])).token as string;
  };
  tokenA = await pair('Tablet Ani');
  tokenB = await pair('Tablet Budi');
}, 60_000);

describe('schema', () => {
  it('can be run again without error, and without undoing what the platform owner saved', async () => {
    await db.exec(`update platform set config = '{"name":"Nama Baru","graceDays":3}'`);
    await db.exec(SCHEMA);
    expect((await rows('select config from platform'))[0].config).toEqual({ name: 'Nama Baru', graceDays: 3 });
    await db.exec(`update platform set config = '{"name":"jepretin","watermark":"didukung oleh jepretin","receiptLine":"@jepretin","graceDays":7}'`);
  });

  it('lets the dashboard hear of used vouchers live, and adds the table to Realtime only once', async () => {
    const fresh = new PGlite();
    await fresh.exec(SUPABASE);
    await fresh.exec('create publication supabase_realtime');
    await fresh.exec(SCHEMA);
    await fresh.exec(SCHEMA);
    const published = await fresh.query<{ tablename: string }>(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`);
    expect(published.rows.map((row) => row.tablename)).toEqual(['vouchers']);
    await fresh.close();
  });

  it('starts with the same platform settings the app shows by default', async () => {
    const fresh = new PGlite();
    await fresh.exec(SUPABASE);
    await fresh.exec(SCHEMA);
    const config = (await fresh.query<{ config: unknown }>('select config from platform')).rows[0].config;
    expect(config).toEqual({ name: 'Hello Snaply', watermark: 'didukung oleh Hello Snaply', receiptLine: 'in collaboration with @hellosnaply', graceDays: 7 });
    // A platform still on the old default line gets the new wording when the file is run again; a line the owner wrote stays.
    await fresh.exec(`update platform set config = config || '{"receiptLine":"@hellosnaply"}'`);
    await fresh.exec(SCHEMA);
    expect((await fresh.query<{ line: string }>(`select config ->> 'receiptLine' line from platform`)).rows[0].line).toBe('in collaboration with @hellosnaply');
    await fresh.exec(`update platform set config = config || '{"receiptLine":"@jepretin"}'`);
    await fresh.exec(SCHEMA);
    expect((await fresh.query<{ line: string }>(`select config ->> 'receiptLine' line from platform`)).rows[0].line).toBe('@jepretin');
    await fresh.close();
  });

  it.skipIf(!OLD_SCHEMA)('replaces the earlier single-owner schema after a reset', async () => {
    const fresh = new PGlite();
    await fresh.exec(SUPABASE);
    await fresh.exec(OLD_SCHEMA);
    await fresh.exec(RESET);
    await fresh.exec(SCHEMA);
    const tables = await fresh.query<{ tablename: string }>(`select tablename from pg_tables where schemaname = 'public' order by 1`);
    expect(tables.rows.map((row) => row.tablename)).toEqual([
      'ai_edits', 'ai_examples', 'devices', 'finance_users', 'frames', 'franchise_secrets', 'franchises', 'group_admins', 'group_franchises', 'members', 'payments', 'payouts', 'platform', 'shares', 'sub_orders', 'superadmins', 'temp_passwords', 'transactions', 'vouchers', 'wallet_banks',
    ]);
    const left = await fresh.query(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname in ('is_owner', 'claim_owner')`);
    expect(left.rows).toHaveLength(0);
    await fresh.close();
  }, 60_000);
});

describe('accounts', () => {
  it('makes only the first account superadmin', async () => {
    await asUser(ANI, async () => {
      const me = await one('select whoami() r');
      expect(me).toMatchObject({ superadmin: false, must_change_password: false, franchise: { id: franchiseA, name: 'Booth Ani' } });
    });
    await asUser(STRANGER, async () => {
      expect(await one('select whoami() r')).toMatchObject({ superadmin: false, franchise: null });
    });
  });

  it('keeps an account on a password from the platform owner shut until it sets its own', async () => {
    const flagged = async () => (await rows('select must_change_password from members where user_id = $1', [ANI]))[0].must_change_password;
    // The platform owner hands Ani a new password. Until she sets her own, her account opens nothing, wherever it asks.
    await asRole('service_role', () => db.query('select svc_member_flag($1, true)', [ANI]));
    await asUser(ANI, async () => {
      expect(await one('select whoami() r')).toMatchObject({ must_change_password: true, franchise: { id: franchiseA, name: 'Booth Ani' } });
      expect(await one('select can_access($1) r', [franchiseA])).toBe(false);
      expect(await one('select can_view($1) r', [franchiseA])).toBe(false);
      expect(await one('select my_franchise() r')).toBeNull();
      expect(await one(`select save_outlet($1, '{}') r`, [franchiseA])).toEqual({ error: 'forbidden' });
      expect(await one('select franchise_status($1) r', [franchiseA])).toEqual({ error: 'forbidden' });
      for (const table of ['franchises', 'devices', 'vouchers', 'transactions']) expect(await rows(`select 1 from ${table}`), table).toHaveLength(0);
      // Saying the password was changed, without changing it, opens nothing either.
      await db.exec('select password_changed()');
      expect((await one('select whoami() r')).must_change_password).toBe(true);
    });
    // The server functions (DOKU keys, accounts) go by the same check.
    await asRole('service_role', async () => expect(await one('select svc_can_access($1, $2) r', [ANI, franchiseA])).toBe(false));
    // Nobody else can clear it for her, and nobody reads the kept password hash.
    await asUser(BUDI, async () => {
      await db.exec('select password_changed()');
      await expect(db.query('select * from temp_passwords')).rejects.toThrow(/permission denied/);
      await expect(db.query(`select remember_temp_password($1, false)`, [ANI])).rejects.toThrow(/permission denied/);
    });
    expect(await flagged()).toBe(true);
    // She sets her own password: her franchise is hers again, and nothing of the old password is kept.
    await setOwnPassword(ANI);
    expect(await flagged()).toBe(false);
    await asUser(ANI, async () => {
      expect(await one('select can_access($1) r', [franchiseA])).toBe(true);
      expect(await rows('select name from franchises')).toEqual([{ name: 'Booth Ani' }]);
      // The dashboard judges the age of files by the database's clock, not by the computer's.
      expect(await one('select server_now() r')).toBeInstanceOf(Date);
    });

    // An account handed a password before the kept hash existed (or through an older dashboard) has no row yet:
    // the schema, run again, records its present password as the one to be replaced.
    await db.query('update members set must_change_password = true where user_id = $1', [ANI]);
    await db.query('delete from temp_passwords where user_id = $1', [ANI]);
    await db.exec(SCHEMA);
    await asUser(ANI, async () => {
      await db.exec('select password_changed()');
      expect(await one('select can_access($1) r', [franchiseA])).toBe(false);
    });
    expect(await flagged()).toBe(true);
    await setOwnPassword(ANI);
    expect(await flagged()).toBe(false);
    // Run again, it records nothing for an account that no longer has to change its password.
    await db.exec(SCHEMA);
    expect(await rows('select 1 from temp_passwords where user_id = $1', [ANI])).toHaveLength(0);
    expect(await rows('select 1 from temp_passwords where user_id = $1', [ANI])).toHaveLength(0);
  });

  it('keeps one account to one franchise', async () => {
    await asRole('service_role', async () => {
      expect((await one('select svc_member_add($1, $2, false) r', [ANI, franchiseB])).error).toBe('taken');
      expect(await one('select svc_can_access($1, $2) r', [ANI, franchiseA])).toBe(true);
      expect(await one('select svc_can_access($1, $2) r', [ANI, franchiseB])).toBe(false);
      expect(await one('select svc_can_access($1, $2) r', [OWNER, franchiseB])).toBe(true);
      expect(await one('select svc_user_by_email($1) r', [' ANI@contoh.id '])).toMatchObject({ user_id: ANI, franchise_id: franchiseA, superadmin: false });
    });
  });
});

describe('one franchise cannot reach another', () => {
  it('shows an admin only their own franchise, devices, vouchers and transactions', async () => {
    await db.query(`select device_push($1, $2::jsonb)`, [tokenA, JSON.stringify([{ id: crypto.randomUUID(), at: new Date().toISOString(), method: 'cash', price: 15000 }])]);
    await db.query(`select device_push($1, $2::jsonb)`, [tokenB, JSON.stringify([{ id: crypto.randomUUID(), at: new Date().toISOString(), method: 'cash', price: 20000 }])]);
    await asUser(ANI, async () => {
      expect((await rows('select id, name from franchises')).map((row) => row.name)).toEqual(['Booth Ani']);
      expect((await rows('select name from devices')).map((row) => row.name)).toEqual(['Tablet Ani']);
      expect(await rows('select code from vouchers order by code')).toHaveLength(2);
      expect((await rows('select price from transactions')).map((row) => row.price)).toEqual([15000]);
      const stats = await rows(`select * from stats_daily(now() - interval '1 day', now() + interval '1 day', 'Asia/Jakarta', null)`);
      expect(stats.map((row) => Number(row.revenue))).toEqual([15000]);
      // Asking for the other franchise by name gives nothing rather than its numbers.
      expect(await rows(`select * from stats_daily(now() - interval '1 day', now() + interval '1 day', 'Asia/Jakarta', $1)`, [franchiseB])).toHaveLength(0);
      expect(await one('select voucher_counts($1) r', [franchiseB])).toMatchObject({ active: 0 });
    });
  });

  it('refuses writes into another franchise', async () => {
    await asUser(ANI, async () => {
      await expect(db.query(`insert into devices (franchise_id, name) values ($1, 'Selundupan')`, [franchiseB])).rejects.toThrow(/row-level security/);
      await expect(db.query(`insert into vouchers (franchise_id, code) values ($1, 'GRATIS-1')`, [franchiseB])).rejects.toThrow(/row-level security/);
      expect((await db.query(`update devices set name = 'Diambil' where name = 'Tablet Budi'`)).affectedRows).toBe(0);
      expect((await db.query(`delete from vouchers where franchise_id = $1`, [franchiseB])).affectedRows).toBe(0);
      // Moving one's own device into the other franchise is refused too.
      await expect(db.query(`update devices set franchise_id = $1 where name = 'Tablet Ani'`, [franchiseB])).rejects.toThrow(/permission denied/);
      const [budi] = await rows(`select id from devices where name = 'Tablet Ani'`);
      expect(await one('select device_unpair($1) r', [budi.id])).toEqual({ ok: true });
      expect(await one(`select save_outlet($1, '{}'::jsonb) r`, [franchiseB])).toEqual({ error: 'forbidden' });
      expect(await one(`select franchise_status($1) r`, [franchiseB])).toEqual({ error: 'forbidden' });
    });
    expect((await rows(`select name from devices where franchise_id = $1`, [franchiseB]))[0].name).toBe('Tablet Budi');
    // Ani unpaired her own tablet just now; it pairs again like any other.
    const [device] = await rows(`select code, pin from devices where name = 'Tablet Ani'`);
    expect(await one(`select device_sync($1) r`, [tokenA])).toEqual({ error: 'unpaired' });
    const first = await one('select device_pair($1, $2) r', [device.code, device.pin]);
    expect(first.replaced).toBe(false);
    // One booth is active on one device: pairing a second one with the same code cuts the first off, and says so.
    const second = await one('select device_pair($1, $2) r', [device.code, device.pin]);
    expect(second.replaced).toBe(true);
    expect(await one(`select device_sync($1) r`, [first.token])).toEqual({ error: 'unpaired' });
    expect((await one(`select device_sync($1) r`, [second.token])).error).toBeUndefined();
    tokenA = second.token;
  });

  it("lets an admin write only what a dashboard needs: no codes, tokens or other tenants' devices", async () => {
    const [other] = await rows(`select id from devices where franchise_id = $1`, [franchiseB]);
    await asUser(ANI, async () => {
      // Device codes are made by the database, so nobody can probe for another franchise's code.
      await expect(db.query(`insert into devices (franchise_id, name, code) values ($1, 'Tebak', 'ZZZ999')`, [franchiseA])).rejects.toThrow(/permission denied/);
      await expect(db.query(`update devices set code = 'ZZZ999'`)).rejects.toThrow(/permission denied/);
      // Nor can a token be planted, or the status and settings columns be stuffed.
      await expect(db.query(`update devices set token_hash = 'abc'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`update devices set status = '{}'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`update devices set settings = '{}'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`update devices set pin = 'abc'`)).rejects.toThrow(/check constraint/);
      expect(await one('select device_unpair($1) r', [other.id])).toEqual({ error: 'not-found' });
      // Vouchers are made and deleted, never marked used, from the dashboard.
      await expect(db.query(`update vouchers set used_at = null`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`insert into vouchers (franchise_id, code, used_by) values ($1, 'X-1', $2)`, [franchiseA, other.id])).rejects.toThrow(/permission denied/);
      // A frame must be a real picture, not an address to fetch.
      const layout = JSON.stringify({ width: 10, height: 10, slots: [{ x: 1, y: 1, w: 5, h: 5 }] });
      await expect(db.query(`insert into frames (franchise_id, name, layout, image) values ($1, 'x', $2::jsonb, 'data:image/svg+xml;base64,AAAA')`, [franchiseA, layout])).rejects.toThrow(/check constraint/);
      await expect(db.query(`insert into frames (franchise_id, name, layout, image, thumb) values ($1, 'x', $2::jsonb, 'data:image/png;base64,AAAA', 'https://contoh.id/x.png')`, [franchiseA, layout])).rejects.toThrow(/check constraint/);
    });
    await asRole('anon', async () => {
      for (const call of [`franchise_state(true, null, 7)`, 'new_device_code()', `device_unpair('${other.id}')`]) {
        await expect(db.query(`select ${call}`)).rejects.toThrow(/permission denied/);
      }
    });
  });

  it('caps how much one franchise can store', async () => {
    const layout = JSON.stringify({ width: 10, height: 10, slots: [{ x: 1, y: 1, w: 5, h: 5 }] });
    await asUser(ANI, async () => {
      await db.query(`insert into frames (franchise_id, name, layout, image) select $1, 'kuota ' || n, $2::jsonb, 'data:image/png;base64,AAAA' from generate_series(1, 20) n`, [franchiseA, layout]);
      await expect(db.query(`insert into frames (franchise_id, name, layout, image) values ($1, 'satu lagi', $2::jsonb, 'data:image/png;base64,AAAA')`, [franchiseA, layout])).rejects.toThrow(/Batas frames/);
      await db.query(`delete from frames where name like 'kuota %'`);
      await expect(db.query(`insert into devices (franchise_id, name) select $1, 'banyak ' || n from generate_series(1, 200) n`, [franchiseA])).rejects.toThrow(/Batas devices/);
    });
    // The other franchise is not affected by the first one's count.
    await asUser(BUDI, () => db.query(`insert into frames (franchise_id, name, layout, image) values ($1, 'punya budi', $2::jsonb, 'data:image/png;base64,AAAA')`, [franchiseB, layout]));
    await db.exec(`delete from frames where name = 'punya budi'`);
  });

  it('keeps subscription, notes and superadmin tools away from franchise admins', async () => {
    await asUser(ANI, async () => {
      await expect(db.query('select note from franchises')).rejects.toThrow(/permission denied/);
      await expect(db.query(`update franchises set paid_until = '2099-01-01'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`insert into members (user_id, franchise_id) values ($1, $2)`, [STRANGER, franchiseA])).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from superadmins')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from franchise_secrets')).rejects.toThrow(/permission denied/);
      expect(await one('select admin_franchises() r')).toEqual({ error: 'forbidden' });
      expect(await one(`select admin_save_franchise($1, 'Punyaku', true, '2099-01-01', null) r`, [franchiseA])).toEqual({ error: 'forbidden' });
      expect(await one(`select admin_members($1) r`, [franchiseA])).toEqual({ error: 'forbidden' });
      await expect(db.query(`update platform set config = '{"name":"punyaku"}'`).then((result) => result.affectedRows)).resolves.toBe(0);
      await expect(db.query(`update platform set superadmin_claimed_at = null`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select svc_doku_get($1)`, [franchiseA])).rejects.toThrow(/permission denied/);
      await expect(db.query(`select svc_member_add($1, $2, false)`, [STRANGER, franchiseA])).rejects.toThrow(/permission denied/);
      await expect(db.query(`select payment_begin('x', 'satu')`)).rejects.toThrow(/permission denied/);
    });
  });

  it('gives someone holding only the public key nothing but the tablet functions', async () => {
    await asRole('anon', async () => {
      for (const table of ['franchises', 'devices', 'transactions', 'vouchers', 'payments', 'shares', 'frames', 'members', 'platform', 'ai_examples', 'temp_passwords']) {
        await expect(db.query(`select * from ${table}`)).rejects.toThrow(/permission denied/);
      }
      for (const call of ['whoami()', 'admin_franchises()', `save_outlet('${franchiseA}', '{}')`, `svc_is_superadmin('${OWNER}')`, `svc_franchise_delete('${franchiseA}')`, `share_lookup(array['x'])`, `token_hash('x')`, `admin_ai_example_set('anime', null)`, `media_can_change('ai-styles/x.webp')`, `media_can_add('ai-styles/x.webp')`, `remember_temp_password('${ANI}', false)`, 'password_changed()', 'server_now()']) {
        await expect(db.query(`select ${call}`)).rejects.toThrow(/permission denied/);
      }
      expect(await one(`select device_sync('salah') r`)).toEqual({ error: 'unpaired' });
    });
  });

  it('tells anyone the platform name and its public lines, and nothing else of the platform', async () => {
    await db.exec(`update platform set config = '{"name":"jepretin","watermark":"didukung oleh jepretin","receiptLine":"@jepretin","graceDays":7,"catatan":"rahasia"}'`);
    for (const role of ['anon', 'service_role'] as const) {
      await asRole(role, async () => {
        expect(await one('select platform_public() r')).toEqual({ name: 'jepretin', watermark: 'didukung oleh jepretin', receiptLine: '@jepretin' });
      });
    }
    await asUser(ANI, async () => {
      expect((await one('select platform_public() r')).name).toBe('jepretin');
    });
    // A platform whose owner saved only a name: the tablet fills the rest with its defaults.
    await db.exec(`update platform set config = '{"name":"Nama Baru"}'`);
    await asRole('anon', async () => {
      expect(await one('select platform_public() r')).toEqual({ name: 'Nama Baru', watermark: null, receiptLine: null });
    });
    await db.exec(`update platform set config = '{"name":"jepretin","watermark":"didukung oleh jepretin","receiptLine":"@jepretin","graceDays":7}'`);
  });

  it('lets the superadmin see and change everything', async () => {
    await asUser(OWNER, async () => {
      expect(await rows('select name from devices order by name')).toHaveLength(2);
      const list = await one('select admin_franchises() r');
      expect(list.franchises.map((f: Row) => [f.name, f.devices, f.members, f.sessions_30d, Number(f.revenue_30d), f.note])).toEqual([
        ['Booth Ani', 1, 1, 1, 15000, 'teman lama'],
        ['Booth Budi', 1, 1, 1, 20000, null],
      ]);
      expect((await one('select admin_members($1) r', [franchiseA])).members[0]).toMatchObject({ email: 'ani@contoh.id' });
      expect((await db.query(`update devices set name = 'Tablet Budi 2' where franchise_id = $1`, [franchiseB])).affectedRows).toBe(1);
      expect((await db.query(`update platform set config = '{"name":"jepretin","graceDays":7}'`)).affectedRows).toBe(1);
      expect(await one(`select save_outlet($1, (select config from franchises where id = $1)) r`, [franchiseB])).toEqual({ ok: true });
    });
  });
});

describe('tablets', () => {
  it('get their own franchise settings, the platform settings and the subscription state', async () => {
    const first = await one(`select device_sync($1, '{"printer":"connected"}'::jsonb, null) r`, [tokenA]);
    expect(first.outlet.brand.title).toBe('Ani Snap');
    expect(first.platform.name).toBe('jepretin');
    expect(first.franchise).toEqual({ id: franchiseA, name: 'Booth Ani' });
    expect(first.subscription).toMatchObject({ active: true, paid_until: null, grace_days: 7, state: 'active' });
    // Nothing changed: the settings are not sent again.
    const again = await one(`select device_sync($1, '{}'::jsonb, $2) r`, [tokenA, first.outlet_version]);
    expect(again.outlet).toBeUndefined();
    expect(again.subscription.state).toBe('active');
    // A change to the platform settings reaches every tablet.
    await db.exec(`update platform set config = config || '{"social":"@jepretin"}'`);
    const after = await one(`select device_sync($1, '{}'::jsonb, $2) r`, [tokenA, first.outlet_version]);
    expect(after.platform.social).toBe('@jepretin');
    expect((await one(`select device_sync($1) r`, [tokenB])).outlet.brand.title).toBe('Budi Booth');
  });

  it('print the platform\'s line at the bottom of the receipt unless the platform owner switched it off for their franchise', async () => {
    await db.exec(`update platform set config = config || '{"receiptLine":"@jepretin"}'`);
    // On for every franchise to begin with.
    expect(await rows('select receipt_line from franchises')).toEqual([{ receipt_line: true }, { receipt_line: true }]);
    const before = await one(`select device_sync($1) r`, [tokenA]);
    expect(before.platform.receiptLine).toBe('@jepretin');

    // A franchise admin cannot take it off; the platform owner can, for one franchise.
    await asUser(ANI, async () => {
      expect(await one('select admin_franchise_receipt_line($1, false) r', [franchiseA])).toEqual({ error: 'forbidden' });
      await expect(db.query('update franchises set receipt_line = false')).rejects.toThrow(/permission denied/);
    });
    await asUser(OWNER, async () => {
      expect((await one('select admin_franchise_receipt_line($1, null) r', [franchiseA])).error).toBe('bad-request');
      expect((await one(`select admin_franchise_receipt_line('00000000-0000-0000-0000-0000000000ff', false) r`)).error).toBe('not-found');
      expect((await one('select admin_franchise_receipt_line($1, false) r', [franchiseA])).ok).toBe(true);
      const list = (await one('select admin_franchises() r')).franchises;
      expect(list.find((row: Row) => row.id === franchiseA).receipt_line).toBe(false);
      expect(list.find((row: Row) => row.id === franchiseB).receipt_line).toBe(true);
    });

    // Its tablets hear of it at their next sync and get an empty line; the rest of the platform's settings stay.
    const off = await one(`select device_sync($1, '{}'::jsonb, $2) r`, [tokenA, before.outlet_version]);
    expect(off.outlet_version).not.toBe(before.outlet_version);
    expect(off.platform).toMatchObject({ name: 'jepretin', receiptLine: '' });
    // The other franchise still prints it.
    expect((await one(`select device_sync($1) r`, [tokenB])).platform.receiptLine).toBe('@jepretin');
    // Anyone asking for the platform's public lines still gets the line itself.
    await asRole('anon', async () => expect((await one('select platform_public() r')).receiptLine).toBe('@jepretin'));

    await asUser(OWNER, async () => expect((await one('select admin_franchise_receipt_line($1, true) r', [franchiseA])).ok).toBe(true));
    const on = await one(`select device_sync($1, '{}'::jsonb, $2) r`, [tokenA, off.outlet_version]);
    expect(on.platform.receiptLine).toBe('@jepretin');
    await asRole('anon', () => expect(db.query(`select admin_franchise_receipt_line('${franchiseA}', false)`)).rejects.toThrow(/permission denied/));
  });

  it('count a paid extra copy as money and paper, not as another session', async () => {
    const session = crypto.randomUUID();
    const copy = crypto.randomUUID();
    const before = await rows(`select * from stats_daily(now() - interval '1 day', now() + interval '1 day', 'Asia/Jakarta', $1)`, [franchiseA]);
    const sum = (list: Row[], key: string) => list.reduce((total, row) => total + Number(row[key]), 0);
    await db.query(`select device_push($1, $2::jsonb)`, [
      tokenA,
      JSON.stringify([
        { id: session, at: new Date().toISOString(), session_no: 7, method: 'voucher', price: 5000, prints: 1 },
        // The second guest in the photo pays cash for a copy of their own.
        { id: copy, at: new Date().toISOString(), session_no: 7, package: 'Cetak ulang', method: 'cash', price: 5000, prints: 1, extra: true },
      ]),
    ]);
    expect((await rows('select extra from transactions where id = $1', [copy]))[0].extra).toBe(true);
    expect((await rows('select extra from transactions where id = $1', [session]))[0].extra).toBe(false);
    const after = await rows(`select * from stats_daily(now() - interval '1 day', now() + interval '1 day', 'Asia/Jakarta', $1)`, [franchiseA]);
    expect(sum(after, 'sessions') - sum(before, 'sessions')).toBe(1);
    expect(sum(after, 'prints') - sum(before, 'prints')).toBe(2);
    expect(sum(after, 'revenue') - sum(before, 'revenue')).toBe(5000);
    await db.query('delete from transactions where id = any($1::uuid[])', [[session, copy]]);
  });

  it('record whether staff confirmed a cash or static-QRIS payment, and count an older tablet as confirmed', async () => {
    const at = new Date().toISOString();
    const loose = crypto.randomUUID();
    const older = crypto.randomUUID();
    await db.query(`select device_push($1, $2::jsonb)`, [
      tokenA,
      JSON.stringify([
        { id: loose, at, method: 'cash', price: 15000, staff_confirmed: false },
        // A tablet that has not updated yet does not send the field.
        { id: older, at, method: 'cash', price: 15000 },
      ]),
    ]);
    const stored = await rows('select id, staff_confirmed from transactions where id = any($1::uuid[])', [[loose, older]]);
    expect(Object.fromEntries(stored.map((row) => [row.id, row.staff_confirmed]))).toEqual({ [loose]: false, [older]: true });
    const listed = await one(`select device_transactions($1, now() - interval '1 day', now() + interval '1 day') r`, [tokenA]);
    expect(listed.rows.find((row: Row) => row.id === loose).staff_confirmed).toBe(false);
    await asUser(ANI, async () => {
      expect((await rows('select staff_confirmed from transactions where id = $1', [loose]))[0].staff_confirmed).toBe(false);
    });
    await db.query('delete from transactions where id = any($1::uuid[])', [[loose, older]]);
  });

  it('redeem only their own franchise vouchers, even when two franchises use the same code', async () => {
    expect(await one(`select device_redeem_voucher($1, 'foto ani22') r`, [tokenB])).toEqual({ status: 'not-found' });
    expect(await one(`select device_redeem_voucher($1, 'fotosama1') r`, [tokenB])).toEqual({ status: 'ok', code: 'FOTO-SAMA1' });
    // Budi's guest used Budi's code; Ani's code with the same letters is still unused.
    expect(await one(`select device_redeem_voucher($1, 'FOTO-SAMA1') r`, [tokenA])).toEqual({ status: 'ok', code: 'FOTO-SAMA1' });
    expect(await one(`select device_redeem_voucher($1, 'FOTO-SAMA1') r`, [tokenA])).toEqual({ status: 'used' });
  });

  it('are charged the price of their own franchise, and payments stay with it', async () => {
    const a = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenA]));
    const b = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenB]));
    expect([a.amount, a.franchise_id]).toEqual([15000, franchiseA]);
    expect([b.amount, b.franchise_id]).toEqual([20000, franchiseB]);
    await asRole('service_role', async () => {
      expect(await one('select payment_franchise($1) r', [b.partner_ref])).toBe(franchiseB);
      expect((await one('select payment_get($1, $2) r', [tokenA, b.id])).error).toBe('not-found');
      expect((await one('select payment_stale($1) r', [tokenA])).franchise_id).toBe(franchiseA);
    });
    await asUser(ANI, async () => {
      expect((await rows('select amount from payments')).map((row) => row.amount)).toEqual([15000]);
    });
  });

  it('fetch only their own franchise custom frames, and only the ones that changed', async () => {
    const layout = JSON.stringify({ width: 100, height: 200, slots: [{ x: 10, y: 10, w: 80, h: 60 }], print: 'ink' });
    await asUser(ANI, () => db.query(`insert into frames (franchise_id, name, layout, image) values ($1, 'Frame Ani', $2::jsonb, 'data:image/png;base64,AAAA')`, [franchiseA, layout]));
    await asUser(BUDI, async () => {
      expect(await rows('select name from frames')).toHaveLength(0);
      await expect(db.query(`insert into frames (franchise_id, name, layout, image) values ($1, 'Selundupan', $2::jsonb, 'data:image/png;base64,AAAA')`, [franchiseA, layout])).rejects.toThrow(/row-level security/);
    });
    const first = await one(`select device_frames($1, '{}'::jsonb) r`, [tokenA]);
    expect(first.frames.map((f: Row) => f.name)).toEqual(['Frame Ani']);
    expect((await one(`select device_frames($1) r`, [tokenB])).ids).toEqual([]);
    const known = JSON.stringify({ [first.frames[0].id]: first.frames[0].updated_at });
    const again = await one(`select device_frames($1, $2::jsonb) r`, [tokenA, known]);
    expect(again.ids).toEqual([first.frames[0].id]);
    expect(again.frames).toEqual([]);
    await db.exec(`update frames set name = 'Frame Ani Baru'`);
    expect((await one(`select device_frames($1, $2::jsonb) r`, [tokenA, known])).frames[0].name).toBe('Frame Ani Baru');
    // The sync tells the tablet when to ask again.
    const before = (await one(`select device_sync($1) r`, [tokenA])).frames_version;
    await db.exec(`update frames set active = false`);
    expect((await one(`select device_sync($1) r`, [tokenA])).frames_version).not.toBe(before);
    expect((await one(`select device_frames($1) r`, [tokenA])).ids).toEqual([]);
  });

  it('show each guest the brand of the franchise that took the photo', async () => {
    await asRole('service_role', async () => {
      expect((await one(`select share_claim($1, 'aaaaaaaaaaa2') r`, [tokenA])).ok).toBe(true);
      expect((await one(`select share_claim($1, 'bbbbbbbbbbb3') r`, [tokenB])).ok).toBe(true);
      expect((await one(`select share_claim($1, 'aaaaaaaaaaa2') r`, [tokenB])).error).toBe('taken');
      const found = await one(`select share_lookup(array['aaaaaaaaaaa2', 'bbbbbbbbbbb3']) r`);
      const brands = Object.fromEntries(found.shares.map((share: Row) => [share.code, share.brand.title]));
      expect(brands).toEqual({ aaaaaaaaaaa2: 'Ani Snap', bbbbbbbbbbb3: 'Budi Booth' });
      expect(found.platform.name).toBe('jepretin');
    });
  });

  it('keep a session downloadable for the days the receipt promises, also one from when that was three days', async () => {
    const days = `select extract(epoch from expires_at - created_at)::int / 86400 r from shares where code = $1`;
    const codes = ['days00000001', 'days00000002', 'days00000003'];
    await asRole('service_role', async () => {
      for (const code of codes) expect((await one(`select share_claim($1, $2) r`, [tokenA, code])).ok).toBe(true);
    });
    expect(await one(days, [codes[0]])).toBe(SHARE_DAYS);
    // Two sessions from before: one still there, one whose files the storage has deleted already.
    await db.query(`update shares set created_at = now() - interval '2 days', expires_at = now() + interval '1 day' where code = $1`, [codes[1]]);
    await db.query(`update shares set created_at = now() - interval '4 days', expires_at = now() - interval '1 day' where code = $1`, [codes[2]]);
    await db.exec(SCHEMA);
    expect(await one(days, [codes[0]])).toBe(SHARE_DAYS);
    expect(await one(days, [codes[1]])).toBe(SHARE_DAYS);
    expect(await one(days, [codes[2]])).toBe(3);
    await db.query(`delete from shares where code = any($1::text[])`, [codes]);
  });

  it('guard the AI edit: only for a franchise that has it, one result per session, three tries, and that franchise\'s monthly limit', async () => {
    const file = (code: string) => JSON.stringify({ key: `s/${code}/p1.jpg`, size: 1000, type: 'image/jpeg' });
    const begin = (code: string, photo = 'p1') => one(`select share_ai_begin($1, 'anime', $2) r`, [code, photo]);
    const finish = (id: string, ok: boolean, result: string | null = null) =>
      one(`select share_ai_finish($1::uuid, $2, $3::jsonb, $4) r`, [id, ok, result, ok ? null : 'ditolak layanan AI']);
    const codes = ['ai0000000001', 'ai0000000002', 'ai0000000003', 'ai0000000004'];
    await asRole('service_role', async () => {
      for (const code of codes) {
        expect((await one(`select share_claim($1, $2) r`, [tokenA, code])).ok).toBe(true);
        expect((await one(`select share_add_file($1, $2, 'p1', $3::jsonb) r`, [tokenA, code, file(code)])).ok).toBe(true);
      }
      // Off for every franchise until the platform owner switches it on for that one.
      expect((await begin(codes[0])).error).toBe('off');
    });
    // Only the platform owner can: a franchise's own admin cannot give themselves the feature.
    await asUser(ANI, async () => {
      expect((await one('select admin_franchise_ai($1, true, 2) r', [franchiseA])).error).toBe('forbidden');
      await db.query('update franchises set ai_enabled = true where id = $1', [franchiseA]).catch(() => undefined);
    });
    expect((await rows('select ai_enabled from franchises where id = $1', [franchiseA]))[0].ai_enabled).toBe(false);
    await asUser(OWNER, async () => {
      expect((await one('select admin_franchise_ai($1, true, 100001) r', [franchiseA])).error).toBe('bad-request');
      expect((await one(`select admin_franchise_ai('00000000-0000-0000-0000-0000000000ff', true, 2) r`)).error).toBe('not-found');
      expect((await one('select admin_franchise_ai($1, true, 2) r', [franchiseA])).ok).toBe(true);
      const listed = (await one('select admin_franchises() r')).franchises as Row[];
      expect(listed.find((row) => row.id === franchiseA)).toMatchObject({ ai_enabled: true, ai_monthly_limit: 2, ai_month: 0 });
      expect(listed.find((row) => row.id === franchiseB)).toMatchObject({ ai_enabled: false, ai_monthly_limit: 300 });
    });
    // The franchise's tablets hear of it at their next sync, and the other franchise's do not.
    expect((await one(`select device_sync($1) r`, [tokenA])).platform.ai).toEqual({ enabled: true });
    expect((await one(`select device_sync($1) r`, [tokenB])).platform.ai).toEqual({ enabled: false });
    await asRole('service_role', async () => {
      // Another franchise's session stays without, whatever franchise A bought.
      expect((await one(`select share_claim($1, 'ai00000000b1') r`, [tokenB])).ok).toBe(true);
      expect((await one(`select share_add_file($1, 'ai00000000b1', 'p1', $2::jsonb) r`, [tokenB, file('ai00000000b1')])).ok).toBe(true);
      expect((await begin('ai00000000b1')).error).toBe('off');
      expect((await one(`select share_lookup(array['ai00000000b1']) r`)).shares[0].ai).toEqual({ on: false, failed: 0, busy: false });

      expect((await begin('ai0000000009')).error).toBe('not-found');
      expect((await begin(codes[0], 'p2')).error).toBe('no-photo');

      // Three tries that fail, then no more; a failure never becomes a result.
      for (let attempt = 0; attempt < 3; attempt++) {
        const started = await begin(codes[0]);
        expect(started).toMatchObject({ ok: true, key: `s/${codes[0]}/p1.jpg`, type: 'image/jpeg' });
        // A second tap while the first is still being drawn is turned away.
        expect((await begin(codes[0])).error).toBe('busy');
        expect((await finish(started.id, false)).ok).toBe(true);
        // Finishing twice changes nothing.
        expect((await finish(started.id, true, '{"key":"x"}')).error).toBe('not-found');
      }
      expect((await begin(codes[0])).error).toBe('tries');
      const failed = (await one(`select share_lookup(array[$1]) r`, [codes[0]])).shares[0];
      expect(failed.ai).toEqual({ on: true, failed: 3, busy: false });
      expect(failed.files.ai).toBeUndefined();

      // One result per session.
      const first = await begin(codes[1]);
      expect((await one(`select share_lookup(array[$1]) r`, [codes[1]])).shares[0].ai).toEqual({ on: true, failed: 0, busy: true });
      await finish(first.id, true, JSON.stringify({ key: `s/${codes[1]}/ai.jpg`, size: 5000, type: 'image/jpeg' }));
      const done = (await one(`select share_lookup(array[$1]) r`, [codes[1]])).shares[0];
      expect(done.files.ai).toMatchObject({ key: `s/${codes[1]}/ai.jpg`, style: 'anime' });
      expect((await begin(codes[1])).error).toBe('used');

      // The franchise's monthly limit (2 here) counts results, not failures.
      const second = await begin(codes[2]);
      await finish(second.id, true, JSON.stringify({ key: `s/${codes[2]}/ai.jpg`, size: 5000, type: 'image/jpeg' }));
      expect((await begin(codes[3])).error).toBe('limit');
    });

    // The platform owner sees this month's use; a franchise admin does not get the platform's totals.
    await asUser(OWNER, async () => {
      const usage = await one('select ai_usage() r');
      expect(usage).toMatchObject({ done: 2, failed: 3, last_error: 'ditolak layanan AI' });
      expect(usage.franchises).toEqual([{ id: franchiseA, name: 'Booth Ani', done: 2 }]);
    });
    await asUser(ANI, async () => {
      expect((await one('select ai_usage() r')).error).toBe('forbidden');
      expect(await rows('select status from ai_edits')).toHaveLength(5);
    });
    await asUser(BUDI, async () => expect(await rows('select status from ai_edits')).toHaveLength(0));
    await asRole('anon', async () => {
      await expect(db.query(`select share_ai_begin('ai0000000004', 'anime', 'p1')`)).rejects.toThrow();
    });

    // Switched off again: no new versions, and the tablets stop sending plain photos.
    const versionOn = (await one(`select device_sync($1) r`, [tokenA])).outlet_version;
    await asUser(OWNER, async () => expect((await one('select admin_franchise_ai($1, false, 2) r', [franchiseA])).ok).toBe(true));
    const off = await one(`select device_sync($1, '{}'::jsonb, $2) r`, [tokenA, versionOn]);
    expect(off.outlet_version).not.toBe(versionOn);
    expect(off.platform.ai).toEqual({ enabled: false });
    await asRole('service_role', async () => expect((await begin(codes[3])).error).toBe('off'));

    await db.query(`delete from shares where code = any($1::text[])`, [[...codes, 'ai00000000b1']]);
    expect(await rows('select 1 from ai_edits')).toHaveLength(0);
    await db.query('update franchises set ai_enabled = false, ai_monthly_limit = 300');
  });

  it('keep a wallet for a franchise that chooses to take QRIS through the platform: fees per payment, one payout request at a time, settled by the owner', async () => {
    const pay = async (token: string) => {
      const made = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [token]));
      await asRole('service_role', () => db.query(`select payment_settle($1, 'paid', '{}'::jsonb)`, [made.id]));
      return made.id as string;
    };
    const summary = (franchise: string) => one('select wallet_summary($1) r', [franchise]);

    // Not a wallet franchise yet: its QRIS goes to its own account, and nothing is held for it.
    const own = await pay(tokenA);
    expect((await rows('select wallet, fee_doku, fee_platform from payments where id = $1', [own]))[0]).toEqual({ wallet: false, fee_doku: 0, fee_platform: 0 });

    // The franchise's own admin chooses titip saldo, and with that agrees to the fees. Another franchise's admin cannot do it for her.
    await asUser(BUDI, async () => expect((await one('select wallet_choose($1, true) r', [franchiseA])).error).toBe('forbidden'));
    await asUser(ANI, async () => {
      expect(await summary(franchiseA)).toMatchObject({ enabled: false, blocked: false, agreed_at: null });
      expect((await one('select wallet_choose($1, null) r', [franchiseA])).error).toBe('bad-request');
      expect((await one('select wallet_choose($1, true) r', [franchiseA])).ok).toBe(true);
      expect((await summary(franchiseA)).agreed_at).toBeTruthy();
    });
    expect((await rows('select wallet_enabled, wallet_blocked, wallet_agreed_by from franchises where id = $1', [franchiseA]))[0]).toEqual({ wallet_enabled: true, wallet_blocked: false, wallet_agreed_by: ANI });
    expect((await rows('select wallet_enabled from franchises where id = $1', [franchiseB]))[0].wallet_enabled).toBe(false);

    // Two payments of 15.000: each leaves 15.000 - 500 (DOKU) - 200 (platform) = 14.300.
    const first = await pay(tokenA);
    await pay(tokenA);
    expect((await rows('select wallet, fee_doku, fee_platform from payments where id = $1', [first]))[0]).toEqual({ wallet: true, fee_doku: 500, fee_platform: 200 });
    // A QR that was never paid adds nothing.
    const open = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenA]));

    // Every charge tells which DOKU account its QR belongs to: the platform's for this one, the franchise's own for the earlier one.
    expect(open.wallet).toBe(true);
    const ownRef = (await rows('select partner_ref from payments where id = $1', [own]))[0].partner_ref;
    await asRole('service_role', async () => {
      expect((await one('select payment_get($1, $2) r', [tokenA, open.id])).wallet).toBe(true);
      expect((await one('select payment_get($1, $2) r', [tokenA, own])).wallet).toBe(false);
      expect(await one('select payment_account($1) r', [open.partner_ref])).toEqual({ franchise_id: franchiseA, wallet: true });
      expect(await one('select payment_account($1) r', [ownRef])).toEqual({ franchise_id: franchiseA, wallet: false });
      expect(await one(`select payment_account('tidak-ada') r`)).toBeNull();
    });
    await asRole('anon', () => expect(db.query(`select payment_account('x')`)).rejects.toThrow(/permission denied/));

    await asUser(ANI, async () => {
      expect(await summary(franchiseA)).toMatchObject({ enabled: true, doku_fee: 500, platform_fee: 200, payout_days: 7, transactions: 2, gross: 30000, fees_doku: 1000, fees_platform: 400, available: 28600, pending: 0, paid_out: 0, bank: null, next_request_at: null });
      // Another franchise's wallet is none of her business.
      expect((await summary(franchiseB)).error).toBe('forbidden');
      expect((await one('select wallet_request($1, 10000) r', [franchiseB])).error).toBe('forbidden');

      // No bank account yet, then a bad one, then a good one.
      expect((await one('select wallet_request($1, 10000) r', [franchiseA])).error).toBe('no-bank');
      expect((await one(`select wallet_save_bank($1, 'BCA', 'bukan nomor', 'Ani') r`, [franchiseA])).error).toBe('bad-request');
      expect((await one(`select wallet_save_bank($1, 'BCA', '1234567890', 'Ani Wijaya') r`, [franchiseA])).ok).toBe(true);
      expect((await summary(franchiseA)).bank).toEqual({ bank: 'BCA', account_no: '1234567890', holder: 'Ani Wijaya' });

      // Never more than what is there.
      expect((await one('select wallet_request($1, 28601) r', [franchiseA])).error).toBe('amount');
      expect((await one('select wallet_request($1, 0) r', [franchiseA])).error).toBe('amount');
      expect((await one('select wallet_request($1, 20000) r', [franchiseA])).ok).toBe(true);
      expect(await summary(franchiseA)).toMatchObject({ available: 8600, pending: 20000, paid_out: 0 });
      // One request at a time.
      expect((await one('select wallet_request($1, 5000) r', [franchiseA])).error).toBe('pending');
      // She cannot mark her own request as paid.
      const mine = (await rows('select id, status, bank from payouts'))[0];
      expect(mine).toMatchObject({ status: 'requested', bank: { bank: 'BCA', account_no: '1234567890', holder: 'Ani Wijaya' } });
      expect((await one('select admin_payout_settle($1, true, null) r', [mine.id])).error).toBe('forbidden');
      expect((await one('select admin_payouts() r')).error).toBe('forbidden');
    });
    // The other franchise sees none of it.
    await asUser(BUDI, async () => {
      expect(await rows('select 1 from payouts')).toHaveLength(0);
      expect(await rows('select 1 from wallet_banks')).toHaveLength(0);
    });

    // The owner sees the request with where to send it, transfers by hand, and marks it.
    let requestId = '';
    await asUser(OWNER, async () => {
      const board = await one('select admin_payouts() r');
      expect(board.requests).toHaveLength(1);
      expect(board.requests[0]).toMatchObject({ franchise: 'Booth Ani', amount: 20000, status: 'requested', bank: { bank: 'BCA', account_no: '1234567890', holder: 'Ani Wijaya' } });
      expect(board.wallets).toEqual([{ id: franchiseA, name: 'Booth Ani', enabled: true, blocked: false, available: 8600, pending: 20000, paid_out: 0 }]);
      expect(board).toMatchObject({ platform_fees: 400, doku_fees: 1000, held: 28600 });
      requestId = board.requests[0].id;
      expect((await one(`select admin_payout_settle($1, true, 'BCA 25/11 ref 778899') r`, [requestId])).ok).toBe(true);
      // Marking it twice changes nothing.
      expect((await one('select admin_payout_settle($1, false, null) r', [requestId])).error).toBe('not-found');
      expect((await one('select admin_payouts() r')).held).toBe(8600);
      expect((await one('select admin_franchises() r')).franchises.find((row: Row) => row.id === franchiseA)).toMatchObject({ wallet_enabled: true, wallet_blocked: false, wallet_available: 8600 });
    });

    await asUser(ANI, async () => {
      expect(await summary(franchiseA)).toMatchObject({ available: 8600, pending: 0, paid_out: 20000 });
      // The next request has to wait its week.
      const soon = await one('select wallet_request($1, 5000) r', [franchiseA]);
      expect(soon.error).toBe('too-soon');
      expect(Date.parse(soon.next_request_at)).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    });
    // A week later she asks again, and this time the owner turns it down: the money is hers again, and she need not wait.
    await db.query(`update payouts set requested_at = requested_at - interval '8 days' where id = $1`, [requestId]);
    await asUser(ANI, async () => expect((await one('select wallet_request($1, 8600) r', [franchiseA])).ok).toBe(true));
    await asUser(OWNER, async () => {
      const open = (await one('select admin_payouts() r')).requests[0];
      expect(open).toMatchObject({ amount: 8600, status: 'requested' });
      expect((await one(`select admin_payout_settle($1, false, 'Nama rekening tidak cocok') r`, [open.id])).ok).toBe(true);
    });
    await asUser(ANI, async () => {
      expect(await summary(franchiseA)).toMatchObject({ available: 8600, pending: 0, paid_out: 20000 });
      expect((await rows(`select note from payouts where status = 'rejected'`))[0].note).toBe('Nama rekening tidak cocok');
      expect((await one('select wallet_request($1, 8600) r', [franchiseA])).ok).toBe(true);
    });

    // New fees apply to new payments only; what was already paid keeps the fees of its day.
    await db.query(`update platform set config = config || '{"wallet": {"dokuFee": 500, "platformFee": 1000, "payoutDays": 3}}'::jsonb where id = 1`);
    const later = await pay(tokenA);
    expect((await rows('select fee_doku, fee_platform from payments where id = $1', [later]))[0]).toEqual({ fee_doku: 500, fee_platform: 1000 });
    expect((await rows('select fee_platform from payments where id = $1', [first]))[0].fee_platform).toBe(200);
    await asUser(ANI, async () => expect(await summary(franchiseA)).toMatchObject({ payout_days: 3, platform_fee: 1000, fees_platform: 1400 }));

    // She goes back to her own account: new QRs no longer go through the platform, but the balance stays to be paid out.
    await asUser(ANI, async () => expect((await one('select wallet_choose($1, false) r', [franchiseA])).ok).toBe(true));
    const after = await pay(tokenA);
    expect((await rows('select wallet from payments where id = $1', [after]))[0].wallet).toBe(false);
    await asUser(ANI, async () => expect(await summary(franchiseA)).toMatchObject({ enabled: false, available: 13500, pending: 8600 }));
    // The QR made while titip saldo was on is still the platform account's, so that it is checked and settled there.
    await db.query(`update payments set created_at = created_at - interval '5 minutes' where id = $1`, [open.id]);
    await asRole('service_role', async () => {
      expect((await one('select payment_get($1, $2) r', [tokenA, open.id])).wallet).toBe(true);
      expect((await one('select payment_stale($1) r', [tokenA])).payments).toMatchObject([{ id: open.id, wallet: true }]);
    });

    // The platform owner can stop titip saldo for one franchise: it is off at once, and cannot be chosen until allowed again.
    await asUser(ANI, async () => {
      expect((await one('select wallet_choose($1, true) r', [franchiseA])).ok).toBe(true);
      expect((await one('select admin_franchise_wallet_allow($1, false) r', [franchiseA])).error).toBe('forbidden');
    });
    await asUser(OWNER, async () => {
      expect((await one('select admin_franchise_wallet_allow($1, null) r', [franchiseA])).error).toBe('bad-request');
      expect((await one('select admin_franchise_wallet_allow($1, false) r', [franchiseA])).ok).toBe(true);
      expect((await one('select admin_franchises() r')).franchises.find((row: Row) => row.id === franchiseA)).toMatchObject({ wallet_enabled: false, wallet_blocked: true });
      expect((await one('select admin_payouts() r')).wallets[0]).toMatchObject({ enabled: false, blocked: true, available: 13500 });
    });
    const stopped = await pay(tokenA);
    expect((await rows('select wallet, fee_platform from payments where id = $1', [stopped]))[0]).toEqual({ wallet: false, fee_platform: 0 });
    await asUser(ANI, async () => {
      expect((await one('select wallet_choose($1, true) r', [franchiseA])).error).toBe('blocked');
      // What she had collected is still hers to ask for.
      expect(await summary(franchiseA)).toMatchObject({ enabled: false, blocked: true, available: 13500, pending: 8600 });
    });
    // Allowing it again does not switch it on: that stays the franchise's own choice.
    await asUser(OWNER, async () => expect((await one('select admin_franchise_wallet_allow($1, true) r', [franchiseA])).ok).toBe(true));
    expect((await rows('select wallet_enabled, wallet_blocked from franchises where id = $1', [franchiseA]))[0]).toEqual({ wallet_enabled: false, wallet_blocked: false });
    await asUser(ANI, async () => expect((await one('select wallet_choose($1, true) r', [franchiseA])).ok).toBe(true));
    // The earlier switch, with which the platform owner turned it on for a franchise, is gone.
    await expect(db.query('select admin_franchise_wallet($1, true)', [franchiseA])).rejects.toThrow(/does not exist/);

    await db.query('delete from payouts');
    await db.query('delete from wallet_banks');
    await db.query('delete from payments where franchise_id = $1', [franchiseA]);
    await db.query('update franchises set wallet_enabled = false, wallet_blocked = false, wallet_agreed_at = null, wallet_agreed_by = null');
    await db.query(`update platform set config = config - 'wallet' where id = 1`);
  });

  it('let finance staff see and settle payout requests, and nothing else of any franchise', async () => {
    await db.query(`insert into auth.users (id, email, encrypted_password) values ($1, 'fina@contoh.id', 'sidik-awal-fina')`, [FINA]);
    // One account, one role: a superadmin or a franchise admin is never also finance staff, nor the other way round.
    await asRole('service_role', async () => {
      expect((await one('select svc_finance_add($1, true) r', [OWNER])).error).toBe('taken');
      expect((await one('select svc_finance_add($1, true) r', [ANI])).error).toBe('taken');
      expect((await one('select svc_finance_add($1, true) r', [FINA])).ok).toBe(true);
      expect((await one('select svc_member_add($1, $2, false) r', [FINA, franchiseA])).error).toBe('taken');
      expect(await one('select svc_user_by_email($1) r', ['fina@contoh.id'])).toMatchObject({ user_id: FINA, finance: true, superadmin: false, franchise_id: null });
      expect(await one('select svc_member_of($1) r', [FINA])).toEqual({ franchise_id: null, superadmin: false, finance: true, group: false });
      expect((await one('select svc_member_of($1) r', [ANI])).finance).toBe(false);
      expect(await one('select svc_is_superadmin($1) r', [FINA])).toBe(false);
      expect(await one('select svc_can_access($1, $2) r', [FINA, franchiseA])).toBe(false);
    });

    // A request to settle: Ani's franchise takes QRIS through the platform, one payment comes in, she asks for 10.000.
    await asUser(ANI, async () => expect((await one('select wallet_choose($1, true) r', [franchiseA])).ok).toBe(true));
    const made = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenA]));
    await asRole('service_role', () => db.query(`select payment_settle($1, 'paid', '{}'::jsonb)`, [made.id]));
    await asUser(ANI, async () => {
      expect((await one(`select wallet_save_bank($1, 'BCA', '1234567890', 'Ani Wijaya') r`, [franchiseA])).ok).toBe(true);
      expect((await one('select wallet_request($1, 10000) r', [franchiseA])).ok).toBe(true);
    });

    let requestId = '';
    // On the password the platform owner made, not even the payouts open.
    await asUser(FINA, async () => {
      expect(await one('select whoami() r')).toMatchObject({ superadmin: false, finance: true, must_change_password: true, franchise: null });
      expect(await one('select is_finance() r')).toBe(false);
      expect(await one('select admin_payouts() r')).toEqual({ error: 'forbidden' });
    });
    await setOwnPassword(FINA);
    await asUser(FINA, async () => {
      expect((await one('select whoami() r')).must_change_password).toBe(false);

      // What the job needs: the open request with where to send it, and each wallet's balance.
      const board = await one('select admin_payouts() r');
      expect(board.requests).toHaveLength(1);
      expect(board.requests[0]).toMatchObject({ franchise: 'Booth Ani', amount: 10000, status: 'requested', settled_by: null, bank: { bank: 'BCA', account_no: '1234567890', holder: 'Ani Wijaya' } });
      expect(board.wallets).toEqual([{ id: franchiseA, name: 'Booth Ani', enabled: true, blocked: false, available: 4300, pending: 10000, paid_out: 0 }]);
      requestId = board.requests[0].id;

      // Nothing of any franchise's dashboard: no rows from the tables, and the franchise and superadmin tools refuse.
      for (const table of ['franchises', 'devices', 'transactions', 'vouchers', 'payments', 'payouts', 'wallet_banks', 'shares', 'frames', 'ai_edits', 'members']) {
        expect(await rows(`select 1 from ${table}`), table).toHaveLength(0);
      }
      for (const table of ['finance_users', 'superadmins', 'franchise_secrets']) {
        await expect(db.query(`select * from ${table}`), table).rejects.toThrow(/permission denied/);
      }
      for (const call of [
        'admin_franchises()', `admin_members('${franchiseA}')`, 'admin_finance()', `admin_franchise_wallet_allow('${franchiseA}', false)`, `wallet_choose('${franchiseA}', false)`,
        `admin_franchise_ai('${franchiseA}', true, 10)`, `admin_save_franchise('${franchiseA}', 'Punyaku', true, null, null)`, 'ai_usage()',
        `franchise_status('${franchiseA}')`, `wallet_summary('${franchiseA}')`, `wallet_request('${franchiseA}', 1000)`,
        `wallet_save_bank('${franchiseA}', 'BCA', '9999999999', 'Fina')`, `save_outlet('${franchiseA}', '{}')`,
      ]) {
        expect(await one(`select ${call} r`), call).toEqual({ error: 'forbidden' });
      }
      await expect(db.query(`update platform set config = '{"name":"punyaku"}'`).then((result) => result.affectedRows)).resolves.toBe(0);
      await expect(db.query(`insert into finance_users (user_id) values ($1)`, [STRANGER])).rejects.toThrow(/permission denied/);
      await expect(db.query(`select svc_finance_add($1, false)`, [STRANGER])).rejects.toThrow(/permission denied/);
      await expect(db.query(`update payouts set status = 'paid'`)).rejects.toThrow(/permission denied/);

      // The transfer is made by hand; marking it records who did.
      expect((await one(`select admin_payout_settle($1, true, 'BCA ref 112233') r`, [requestId])).ok).toBe(true);
      expect((await one('select admin_payouts() r')).requests[0]).toMatchObject({ status: 'paid', note: 'BCA ref 112233', settled_by: 'fina@contoh.id' });
    });
    expect((await rows('select settled_by from payouts where id = $1', [requestId]))[0].settled_by).toBe(FINA);

    // Only the platform owner sees who the finance staff are.
    await asUser(OWNER, async () => {
      const staff = (await one('select admin_finance() r')).users;
      expect(staff).toHaveLength(1);
      expect(staff[0]).toMatchObject({ user_id: FINA, email: 'fina@contoh.id', must_change_password: false });
      expect((await one('select admin_payouts() r')).requests[0].settled_by).toBe('fina@contoh.id');
    });
    await asUser(ANI, async () => {
      expect(await one('select admin_finance() r')).toEqual({ error: 'forbidden' });
      expect(await one('select is_finance() r')).toBe(false);
    });
    await asRole('anon', async () => {
      for (const call of ['is_finance()', 'admin_finance()', 'admin_payouts()', `admin_payout_settle('${requestId}', true, null)`]) {
        await expect(db.query(`select ${call}`), call).rejects.toThrow(/permission denied/);
      }
    });

    // Taken off the job: the same login gets nothing any more.
    await asRole('service_role', () => db.query('select svc_finance_remove($1)', [FINA]));
    await asUser(FINA, async () => {
      expect(await one('select whoami() r')).toMatchObject({ superadmin: false, finance: false, franchise: null });
      expect(await one('select admin_payouts() r')).toEqual({ error: 'forbidden' });
      expect(await one(`select admin_payout_settle($1, false, null) r`, [requestId])).toEqual({ error: 'forbidden' });
    });

    await db.query('delete from payouts');
    await db.query('delete from wallet_banks');
    await db.query('delete from payments where franchise_id = $1', [franchiseA]);
    await db.query('update franchises set wallet_enabled = false, wallet_agreed_at = null, wallet_agreed_by = null where id = $1', [franchiseA]);
    await db.query('delete from auth.users where id = $1', [FINA]);
  });

  it('let an admin grup watch the franchises picked for it, change nothing there, and see nothing of the others', async () => {
    await db.query(`insert into auth.users (id, email, encrypted_password) values ($1, 'gina@contoh.id', 'sidik-awal-gina')`, [GINA]);
    // One account, one role: not a superadmin, a franchise admin or finance staff as well, nor the other way round.
    await asRole('service_role', async () => {
      expect((await one('select svc_group_add($1, true) r', [OWNER])).error).toBe('taken');
      expect((await one('select svc_group_add($1, true) r', [ANI])).error).toBe('taken');
      expect((await one('select svc_group_add($1, true) r', [GINA])).ok).toBe(true);
      expect((await one('select svc_member_add($1, $2, false) r', [GINA, franchiseA])).error).toBe('taken');
      expect((await one('select svc_finance_add($1, false) r', [GINA])).error).toBe('taken');
      expect(await one('select svc_user_by_email($1) r', ['gina@contoh.id'])).toMatchObject({ user_id: GINA, group: true, finance: false, superadmin: false, franchise_id: null });
      expect(await one('select svc_member_of($1) r', [GINA])).toEqual({ franchise_id: null, superadmin: false, finance: false, group: true });
      expect((await one('select svc_member_of($1) r', [ANI])).group).toBe(false);
      // The functions that change a franchise's payment keys go by this check, and it does not know her.
      expect(await one('select svc_can_access($1, $2) r', [GINA, franchiseA])).toBe(false);
    });

    // Nothing was picked for her yet: she is signed in, and empty-handed. She cannot pick for herself.
    await asUser(GINA, async () => {
      expect(await one('select whoami() r')).toMatchObject({ superadmin: false, finance: false, group: true, must_change_password: true, franchise: null });
    });
    await setOwnPassword(GINA);
    await asUser(GINA, async () => {
      expect((await one('select whoami() r')).must_change_password).toBe(false);
      expect((await one('select group_overview() r')).franchises).toEqual([]);
      expect(await rows('select id from franchises')).toHaveLength(0);
      expect(await one('select franchise_status($1) r', [franchiseA])).toEqual({ error: 'forbidden' });
      expect(await one('select admin_group_set($1, $2) r', [GINA, [franchiseA, franchiseB]])).toEqual({ error: 'forbidden' });
      await expect(db.query('insert into group_franchises (user_id, franchise_id) values ($1, $2)', [GINA, franchiseA])).rejects.toThrow(/permission denied/);
    });
    await asUser(ANI, async () => {
      expect(await one('select admin_groups() r')).toEqual({ error: 'forbidden' });
      expect(await one('select admin_group_set($1, $2) r', [GINA, [franchiseA]])).toEqual({ error: 'forbidden' });
      expect(await one('select group_overview() r')).toEqual({ error: 'forbidden' });
    });

    // The platform owner picks Ani's franchise for her. A franchise that does not exist is left out.
    await asUser(OWNER, async () => {
      expect((await one('select admin_group_set($1, $2) r', [STRANGER, [franchiseA]])).error).toBe('not-found');
      expect(await one('select admin_group_set($1, $2) r', [GINA, [franchiseA, '00000000-0000-0000-0000-0000000000ff']])).toEqual({ ok: true, count: 1 });
      expect((await one('select admin_groups() r')).users).toMatchObject([{ user_id: GINA, email: 'gina@contoh.id', must_change_password: false, franchises: [franchiseA] }]);
    });
    // Handed a new password by the platform owner, she sees nothing of it until she sets her own again.
    await asRole('service_role', () => db.query('select svc_group_flag($1, true)', [GINA]));
    await asUser(GINA, async () => {
      expect(await one('select can_view($1) r', [franchiseA])).toBe(false);
      expect(await one('select my_group() r')).toEqual([]);
      expect(await one('select group_overview() r')).toEqual({ error: 'forbidden' });
      expect(await rows('select 1 from franchises')).toHaveLength(0);
      expect(await one('select franchise_status($1) r', [franchiseA])).toEqual({ error: 'forbidden' });
    });
    await setOwnPassword(GINA);
    const paid = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenA]));
    await asRole('service_role', () => db.query(`select payment_settle($1, 'paid', '{}'::jsonb)`, [paid.id]));
    const vouchersBefore = (await rows('select count(*)::int as n from vouchers where franchise_id = $1', [franchiseA]))[0].n;
    expect(vouchersBefore).toBeGreaterThan(0);

    await asUser(GINA, async () => {
      // What she watches: that franchise with its settings, sessions, payments, vouchers and wallet.
      const overview = (await one('select group_overview() r')).franchises;
      expect(overview).toMatchObject([{ id: franchiseA, name: 'Booth Ani', state: 'active', devices: 1 }]);
      // The platform owner's own note about a franchise is not hers to read.
      expect(overview[0]).not.toHaveProperty('note');
      await expect(db.query('select note from franchises')).rejects.toThrow(/permission denied/);
      expect(await rows('select id, name from franchises')).toEqual([{ id: franchiseA, name: 'Booth Ani' }]);
      expect((await rows('select config from franchises'))[0].config.brand.title).toBe('Ani Snap');
      expect((await one('select franchise_status($1) r', [franchiseA])).name).toBe('Booth Ani');
      expect(await one('select wallet_summary($1) r', [franchiseA])).toMatchObject({ enabled: false, available: 0 });
      expect(await rows('select distinct franchise_id from payments')).toEqual([{ franchise_id: franchiseA }]);
      expect(await rows('select distinct franchise_id from vouchers')).toEqual([{ franchise_id: franchiseA }]);
      const counts = await one('select voucher_counts($1) r', [franchiseA]);
      expect(counts.active + counts.used + counts.expired).toBe(vouchersBefore);
      await db.query(`select * from stats_daily(now() - interval '1 day', now() + interval '1 day', 'Asia/Jakarta', $1)`, [franchiseA]);

      // Tablets only through the watching function, without what pairs a tablet or what a tablet keeps.
      expect(await rows('select 1 from devices')).toHaveLength(0);
      const devices = (await one('select view_devices($1) r', [franchiseA])).devices;
      expect(devices).toMatchObject([{ name: 'Tablet Ani', active: true }]);
      for (const secret of ['code', 'pin', 'pin_fails', 'token_hash', 'settings']) expect(devices[0], secret).not.toHaveProperty(secret);

      // The other franchise stays closed.
      for (const call of [`franchise_status('${franchiseB}')`, `view_devices('${franchiseB}')`, `wallet_summary('${franchiseB}')`]) {
        expect(await one(`select ${call} r`), call).toEqual({ error: 'forbidden' });
      }
      expect(await rows('select 1 from vouchers where franchise_id = $1', [franchiseB])).toHaveLength(0);
      expect(await rows('select 1 from franchises where id = $1', [franchiseB])).toHaveLength(0);

      // Watching is all she does: every way of changing something refuses, or finds nothing to change.
      for (const call of [
        `save_outlet('${franchiseA}', '{}')`, `wallet_choose('${franchiseA}', true)`, `wallet_save_bank('${franchiseA}', 'BCA', '9999999999', 'Gina')`,
        `wallet_request('${franchiseA}', 1000)`, 'admin_franchises()', `admin_members('${franchiseA}')`, 'admin_payouts()', 'admin_finance()', 'admin_groups()',
        `admin_franchise_wallet_allow('${franchiseA}', false)`, `admin_franchise_ai('${franchiseA}', true, 10)`,
        `admin_save_franchise('${franchiseA}', 'Punyaku', true, null, null)`, 'ai_usage()',
      ]) {
        expect(await one(`select ${call} r`), call).toEqual({ error: 'forbidden' });
      }
      await expect(db.query(`insert into vouchers (franchise_id, code) values ($1, 'FOTO-GINA1')`, [franchiseA])).rejects.toThrow(/row-level security/);
      await expect(db.query(`insert into devices (franchise_id, name) values ($1, 'Tablet Gina')`, [franchiseA])).rejects.toThrow(/row-level security/);
      await expect(db.query(`insert into frames (franchise_id, name, layout, image, thumb) values ($1, 'x', '{}', 'x', 'x')`, [franchiseA])).rejects.toThrow(/row-level security|violates/);
      expect((await db.query('delete from vouchers')).affectedRows).toBe(0);
      expect((await db.query(`update devices set name = 'punyaku'`)).affectedRows).toBe(0);
      expect((await db.query(`update platform set config = '{"name":"punyaku"}'`)).affectedRows).toBe(0);
      await expect(db.query(`update franchises set name = 'punyaku'`)).rejects.toThrow(/permission denied/);
      for (const table of ['group_admins', 'group_franchises', 'superadmins', 'finance_users', 'franchise_secrets']) {
        await expect(db.query(`select * from ${table}`), table).rejects.toThrow(/permission denied/);
      }
      await expect(db.query(`select svc_group_add($1, false)`, [STRANGER])).rejects.toThrow(/permission denied/);
    });
    expect((await rows('select count(*)::int as n from vouchers where franchise_id = $1', [franchiseA]))[0].n).toBe(vouchersBefore);
    expect((await rows('select name from devices where franchise_id = $1', [franchiseA]))[0].name).toBe('Tablet Ani');

    // The franchise's own admin is none the wiser, and sees no more than before.
    await asUser(BUDI, async () => expect(await rows('select name from franchises')).toEqual([{ name: 'Booth Budi' }]));

    // The platform owner changes the pick: Budi's franchise instead of Ani's.
    await asUser(OWNER, async () => expect(await one('select admin_group_set($1, $2) r', [GINA, [franchiseB]])).toEqual({ ok: true, count: 1 }));
    await asUser(GINA, async () => {
      expect(await one('select franchise_status($1) r', [franchiseA])).toEqual({ error: 'forbidden' });
      expect((await one('select franchise_status($1) r', [franchiseB])).name).toBe('Booth Budi');
      expect(await rows('select name from franchises')).toEqual([{ name: 'Booth Budi' }]);
      // The payment made at Ani's booth a moment ago is out of her sight again.
      expect(await rows('select 1 from payments where franchise_id = $1', [franchiseA])).toHaveLength(0);
    });
    await asRole('anon', async () => {
      for (const call of ['my_group()', `can_view('${franchiseA}')`, 'group_overview()', `view_devices('${franchiseA}')`, 'admin_groups()']) {
        await expect(db.query(`select ${call}`), call).rejects.toThrow(/permission denied/);
      }
    });

    // Taken off the job: the same login gets nothing any more, and nothing of hers is left behind.
    await asRole('service_role', () => db.query('select svc_group_remove($1)', [GINA]));
    expect(await rows('select 1 from group_franchises')).toHaveLength(0);
    await asUser(GINA, async () => {
      expect(await one('select whoami() r')).toMatchObject({ superadmin: false, group: false, franchise: null });
      expect(await rows('select 1 from franchises')).toHaveLength(0);
      expect(await one('select group_overview() r')).toEqual({ error: 'forbidden' });
      expect(await one('select view_devices($1) r', [franchiseB])).toEqual({ error: 'forbidden' });
    });

    await db.query('delete from payments where franchise_id = $1', [franchiseA]);
    await db.query('delete from auth.users where id = $1', [GINA]);
  });

  it('never lets the platform fee take more than what is left after DOKU\'s', async () => {
    await db.query('update franchises set wallet_enabled = true where id = $1', [franchiseB]);
    await db.query(`update franchises set config = jsonb_set(config, '{packages}', '[{"id": "satu", "name": "murah", "price": 600, "active": true}]'::jsonb) where id = $1`, [franchiseB]);
    const cheap = await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenB]));
    expect((await rows('select amount, fee_doku, fee_platform from payments where id = $1', [cheap.id]))[0]).toEqual({ amount: 600, fee_doku: 500, fee_platform: 100 });
    await db.query('delete from payments where franchise_id = $1', [franchiseB]);
    await db.query(`update franchises set wallet_enabled = false, config = jsonb_set(config, '{packages}', '[{"id": "satu", "name": "1 lembar", "price": 20000, "active": true}]'::jsonb) where id = $1`, [franchiseB]);
  });

  it('carry the earlier platform-wide AI switch over to every franchise, once', async () => {
    // Before the switch moved to each franchise, it was one setting for all of them.
    await db.query(`update platform set config = config || '{"ai": {"enabled": true, "monthlyLimit": 50}}'::jsonb where id = 1`);
    await db.exec(SCHEMA);
    expect(await rows('select ai_enabled, ai_monthly_limit from franchises order by name')).toEqual([
      { ai_enabled: true, ai_monthly_limit: 50 },
      { ai_enabled: true, ai_monthly_limit: 50 },
    ]);
    expect((await rows(`select config ? 'ai' as has from platform where id = 1`))[0].has).toBe(false);
    // Running the schema again does not switch a franchise back on that the owner has switched off since.
    await db.query('update franchises set ai_enabled = false where id = $1', [franchiseB]);
    await db.exec(SCHEMA);
    expect((await rows('select ai_enabled from franchises where id = $1', [franchiseB]))[0].ai_enabled).toBe(false);
    expect((await rows('select ai_enabled from franchises where id = $1', [franchiseA]))[0].ai_enabled).toBe(true);
    await db.query('update franchises set ai_enabled = false, ai_monthly_limit = 300');
  });
});

describe('public files', () => {
  const EXAMPLE = 'https://contoh.supabase.co/storage/v1/object/public/media/ai-styles/anime-1.webp';
  const put = (name: string, bucket = 'media') => db.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name]);
  const names = async () => (await rows('select name from storage.objects order by name')).map((row) => row.name);

  it('keep welcome screens and AI examples in one public bucket, with a size and type limit', async () => {
    const [bucket] = await rows(`select public, file_size_limit::int as size, allowed_mime_types from storage.buckets where id = 'media'`);
    expect(bucket).toEqual({ public: true, size: 30 * 1024 * 1024, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm'] });
    // Running the schema again keeps the one bucket.
    await db.exec(SCHEMA);
    expect(await rows(`select id from storage.buckets`)).toEqual([{ id: 'media' }]);
  });

  it('let a franchise change only its own welcome screen files, and only the platform owner the AI examples', async () => {
    await db.exec(`insert into storage.buckets (id, name) values ('lain', 'lain') on conflict do nothing`);
    await asUser(OWNER, async () => {
      await put(`welcome/${franchiseB}/budi.jpg`);
      await put('ai-styles/anime-1.webp');
    });
    await asUser(ANI, async () => {
      await put(`welcome/${franchiseA}/ani.jpg`);
      for (const name of [`welcome/${franchiseB}/ani.jpg`, 'ai-styles/anime-2.webp', 'welcome/bukan-franchise/ani.jpg', `welcome/${franchiseA}/folder/ani.jpg`, `welcome/${franchiseA}/`, `welcome/${franchiseA}/.ani`, 'lain/ani.jpg']) {
        await expect(put(name), name).rejects.toThrow(/row-level security/);
      }
      await expect(put(`welcome/${franchiseA}/ani.jpg`, 'lain')).rejects.toThrow(/row-level security/);
      // She sees, renames and removes her own files only.
      expect(await names()).toEqual([`welcome/${franchiseA}/ani.jpg`]);
      expect((await db.query(`update storage.objects set name = name || '.x'`)).affectedRows).toBe(1);
      expect((await db.query(`update storage.objects set name = 'ai-styles/curian.jpg'`).catch((error: Error) => error)) instanceof Error).toBe(true);
      expect((await db.query('delete from storage.objects')).affectedRows).toBe(1);
    });
    await asUser(BUDI, async () => {
      expect(await names()).toEqual([`welcome/${franchiseB}/budi.jpg`]);
    });
    // An admin still on the password the platform owner made changes nothing.
    await asRole('service_role', () => db.query('select svc_member_flag($1, true)', [BUDI]));
    await asUser(BUDI, async () => {
      await expect(put(`welcome/${franchiseB}/budi-2.jpg`)).rejects.toThrow(/row-level security/);
      expect(await names()).toEqual([]);
    });
    await setOwnPassword(BUDI);
    // Watching a franchise, or settling payouts, is not changing it.
    await db.query(`insert into auth.users (id, email, encrypted_password) values ($1, 'gina@contoh.id', 'sidik-gina'), ($2, 'fina@contoh.id', 'sidik-fina')`, [GINA, FINA]);
    await asRole('service_role', async () => {
      expect((await one('select svc_group_add($1, false) r', [GINA])).ok).toBe(true);
      expect((await one('select svc_finance_add($1, false) r', [FINA])).ok).toBe(true);
    });
    await asUser(OWNER, async () => expect((await one('select admin_group_set($1, $2) r', [GINA, [franchiseA, franchiseB]])).count).toBe(2));
    await asUser(GINA, async () => expect(await one('select can_view($1) r', [franchiseB])).toBe(true));
    for (const watcher of [GINA, FINA]) {
      await asUser(watcher, async () => {
        await expect(put(`welcome/${franchiseA}/lihat.jpg`)).rejects.toThrow(/row-level security/);
        expect(await names()).toEqual([]);
        expect((await db.query('delete from storage.objects')).affectedRows).toBe(0);
        expect((await db.query(`update storage.objects set name = name || '.x'`)).affectedRows).toBe(0);
      });
    }
    await asRole('service_role', async () => {
      await db.query('select svc_group_remove($1)', [GINA]);
      await db.query('select svc_finance_remove($1)', [FINA]);
    });
    await db.query('delete from auth.users where id = any($1)', [[GINA, FINA]]);
    await asRole('anon', async () => {
      await expect(put(`welcome/${franchiseA}/x.jpg`)).rejects.toThrow(/row-level security/);
      expect(await names()).toEqual([]);
      expect((await db.query('delete from storage.objects')).affectedRows).toBe(0);
    });
    await asUser(OWNER, async () => {
      expect(await names()).toEqual(['ai-styles/anime-1.webp', `welcome/${franchiseB}/budi.jpg`]);
      expect((await db.query('delete from storage.objects')).affectedRows).toBe(2);
    });
    await db.exec(`delete from storage.buckets where id = 'lain'`);
  });

  it('let one franchise keep only a few welcome screen files at a time', async () => {
    await asUser(ANI, async () => {
      for (let i = 0; i < 8; i++) await put(`welcome/${franchiseA}/${i}.jpg`);
      await expect(put(`welcome/${franchiseA}/8.jpg`)).rejects.toThrow(/row-level security/);
      // Removing one that is not used makes room again.
      await db.query('delete from storage.objects where name = $1', [`welcome/${franchiseA}/0.jpg`]);
      await put(`welcome/${franchiseA}/8.jpg`);
    });
    // Each franchise counts on its own, and the limit holds for the platform owner too.
    await asUser(BUDI, () => put(`welcome/${franchiseB}/budi.jpg`));
    await asUser(OWNER, async () => {
      await expect(put(`welcome/${franchiseA}/pemilik.jpg`)).rejects.toThrow(/row-level security/);
      await put('ai-styles/anime-9.webp');
      expect((await db.query('delete from storage.objects')).affectedRows).toBe(10);
    });
  });

  it('keep the welcome screen when an older dashboard saves the settings without it', async () => {
    const [{ config: before }] = await rows('select config from franchises where id = $1', [franchiseB]);
    const welcome = { background: 'color', color: '#112233' };
    const saved = async () => (await rows(`select config -> 'welcome' as w from franchises where id = $1`, [franchiseB]))[0].w;
    await asUser(BUDI, async () => {
      expect((await one('select save_outlet($1, $2::jsonb) r', [franchiseB, JSON.stringify({ ...before, welcome })])).ok).toBe(true);
      expect((await one('select save_outlet($1, $2::jsonb) r', [franchiseB, JSON.stringify({ ...before, brand: { title: 'Lama' } })])).ok).toBe(true);
      expect(await saved()).toEqual(welcome);
      expect((await rows('select config -> \'brand\' as b from franchises where id = $1', [franchiseB]))[0].b).toEqual({ title: 'Lama' });
      // The dashboard of this version always sends it, also to go back to the theme.
      expect((await one('select save_outlet($1, $2::jsonb) r', [franchiseB, JSON.stringify({ ...before, welcome: { background: 'theme' } })])).ok).toBe(true);
      expect(await saved()).toEqual({ background: 'theme' });
    });
    await db.query('update franchises set config = $2::jsonb where id = $1', [franchiseB, JSON.stringify(before)]);
  });

  it('give guests the AI style examples, never the sample photo they were made from', async () => {
    await asUser(OWNER, async () => {
      expect(await one('select admin_ai_example_set($1, $2) r', ['anime', EXAMPLE])).toEqual({ ok: true });
      expect(await one('select admin_ai_example_set($1, $2) r', ['sample', EXAMPLE.replace('anime-1.webp', 'sample-1.jpg')])).toEqual({ ok: true });
      for (const [style, url] of [['anime', 'javascript:alert(1)'], ['anime', 'http://contoh.id/a.jpg'], ['Anime!', EXAMPLE], ['anime', `https://${'x'.repeat(600)}`]]) {
        expect(await one('select admin_ai_example_set($1, $2) r', [style, url]), `${style} ${url.slice(0, 30)}`).toEqual({ error: 'bad-request' });
      }
      expect(await rows('select style from ai_examples order by 1')).toEqual([{ style: 'anime' }, { style: 'sample' }]);
    });
    await asUser(ANI, async () => {
      expect(await one(`select admin_ai_example_set('anime', null) r`)).toEqual({ error: 'forbidden' });
      expect(await rows('select style from ai_examples')).toEqual([]);
      await expect(db.query(`insert into ai_examples (style, url) values ('komik', $1)`, [EXAMPLE])).rejects.toThrow(/permission denied/);
    });
    await asRole('service_role', async () => {
      expect((await one(`select share_lookup(array['x']) r`)).ai_examples).toEqual({ anime: EXAMPLE });
    });
    await asUser(OWNER, async () => {
      expect(await one(`select admin_ai_example_set('anime', null) r`)).toEqual({ ok: true });
      expect(await one(`select admin_ai_example_set('sample', null) r`)).toEqual({ ok: true });
    });
    await asRole('service_role', async () => {
      expect((await one(`select share_lookup(array['x']) r`)).ai_examples).toEqual({});
    });
  });
});

describe('subscription', () => {
  const setPaidUntil = (daysFromToday: number | null, active = true) =>
    asUser(OWNER, () =>
      one(
        `select admin_save_franchise($1, 'Booth Budi', $2, case when $3::int is null then null else (now() at time zone 'Asia/Jakarta')::date + $3::int end, null) r`,
        [franchiseB, active, daysFromToday],
      ),
    );
  const state = async () => (await one(`select device_sync($1) r`, [tokenB])).subscription.state;

  it('runs through its paid date, then a grace period, then stops the booth', async () => {
    await setPaidUntil(0);
    expect(await state()).toBe('active');
    await setPaidUntil(-1);
    expect(await state()).toBe('grace');
    await setPaidUntil(-7);
    expect(await state()).toBe('grace');
    await setPaidUntil(-8);
    expect(await state()).toBe('expired');
    expect((await asRole('service_role', () => one(`select payment_begin($1, 'satu') r`, [tokenB]))).error).toBe('subscription');
    expect(await one(`select device_redeem_voucher($1, 'APA-SAJA') r`, [tokenB])).toEqual({ status: 'subscription' });
    // Sessions already taken are still recorded, and the other franchise is not affected.
    expect((await one(`select device_push($1, '[]'::jsonb) r`, [tokenB])).ok).toBe(true);
    expect((await one(`select device_sync($1) r`, [tokenA])).subscription.state).toBe('active');
    await asUser(BUDI, async () => {
      expect(await one('select franchise_status($1) r', [franchiseB])).toMatchObject({ state: 'expired', grace_days: 7 });
    });
  });

  it('can be stopped and resumed by the superadmin', async () => {
    await setPaidUntil(30, false);
    expect(await state()).toBe('suspended');
    await setPaidUntil(30, true);
    expect(await state()).toBe('active');
    await setPaidUntil(null);
    expect(await state()).toBe('active');
  });
});

describe('booth packages', () => {
  const perBooth = (on: boolean) => asUser(OWNER, () => one('select admin_franchise_per_booth($1, $2) r', [franchiseB, on]));
  const sync = async () => (await one(`select device_sync($1) r`, [tokenB])).subscription;
  const booth = async () => (await rows(`select id, name, sub_until from devices where token_hash = token_hash($1)`, [tokenB]))[0];
  const service = <T>(work: () => Promise<T>) => asRole('service_role', work);

  it('offer the promo price while the promo runs and the normal price after it, in an order the owner can change', async () => {
    await asUser(BUDI, async () => {
      const offer = await one('select sub_plans() r');
      expect(offer.promo).toBe(true);
      expect(offer.promo_until).toBe('2027-02-28');
      expect(offer.plans.map((plan: Row) => [plan.id, plan.days, plan.normal, plan.price])).toEqual([
        ['harian', 1, 15000, 10000], ['mingguan', 7, 30000, 25000], ['1-bulan', 30, 50000, 45000],
        ['3-bulan', 90, 135000, 120000], ['6-bulan', 180, 250000, 225000], ['12-bulan', 365, 450000, 425000],
      ]);
      // The list is the platform owner's to change, and the saved column is not readable around the functions.
      expect(await one('select admin_sub_plans() r')).toEqual({ error: 'forbidden' });
      expect(await one(`select admin_save_sub_plans('[]'::jsonb, null) r`)).toEqual({ error: 'forbidden' });
      await expect(db.query('select subscription from platform')).rejects.toThrow(/permission denied/);
    });
    await asUser(OWNER, async () => {
      const plans = [
        { id: 'bulanan', name: 'Bulanan', days: 30, normal: 60000, promo: 40000, active: true },
        { id: 'tahunan', name: 'Tahunan', days: 365, normal: 500000, promo: 600000, active: true },
        { id: 'lama', name: 'Lama', days: 3, normal: 9000, promo: null, active: false },
      ];
      // The promo ended yesterday: everything is back at its normal price.
      expect(await one(`select admin_save_sub_plans($1::jsonb, (now() at time zone 'Asia/Jakarta')::date - 1) r`, [JSON.stringify(plans)])).toEqual({ ok: true });
      let offer = await one('select sub_plans() r');
      expect(offer.promo).toBe(false);
      expect(offer.plans.map((plan: Row) => [plan.id, plan.price])).toEqual([['bulanan', 60000], ['tahunan', 500000]]);
      // With no end date the promo price holds; one that is not cheaper than the normal price is no promo.
      expect(await one(`select admin_save_sub_plans($1::jsonb, null) r`, [JSON.stringify(plans)])).toEqual({ ok: true });
      offer = await one('select sub_plans() r');
      expect(offer.plans.map((plan: Row) => [plan.id, plan.price])).toEqual([['bulanan', 40000], ['tahunan', 500000]]);
      expect((await one('select admin_sub_plans() r')).plans).toHaveLength(3);
      for (const bad of [[{ id: 'x', name: '', days: 1, normal: 5000 }], [{ id: 'x', name: 'X', days: 0, normal: 5000 }], [{ id: 'x', name: 'X', days: 1, normal: 5 }],
                         [{ id: 'x', name: 'X', days: 1, normal: 5000 }, { id: 'x', name: 'Y', days: 2, normal: 6000 }], { plans: [] }]) {
        expect(await one(`select admin_save_sub_plans($1::jsonb, null) r`, [JSON.stringify(bad)])).toEqual({ error: 'bad-request' });
      }
    });
  });

  it('are only sold where the platform owner switched them on, and then decide alone whether the booth runs', async () => {
    const device = await booth();
    await asUser(BUDI, async () => {
      expect(await one('select admin_franchise_per_booth($1, true) r', [franchiseB])).toEqual({ error: 'forbidden' });
      expect(await one('select sub_begin($1, $2) r', [device.id, 'bulanan'])).toEqual({ error: 'not-per-booth' });
      expect(await one('select sub_overview($1) r', [franchiseB])).toMatchObject({ per_booth: false, until: { [device.id]: null } });
    });
    // The franchise's own subscription is fine, and still the booth stops: from now on only its package counts.
    expect((await sync()).state).toBe('active');
    expect(await perBooth(true)).toEqual({ ok: true });
    const stopped = await sync();
    expect(stopped).toMatchObject({ state: 'expired', per_booth: true, booth_until: null, grace_days: 0, paid_until: '2000-01-01' });
    expect((await service(() => one(`select payment_begin($1, 'satu') r`, [tokenB]))).error).toBe('subscription');
    expect(await one(`select device_redeem_voucher($1, 'APA-SAJA') r`, [tokenB])).toEqual({ status: 'subscription' });
    await asUser(BUDI, async () => {
      // The franchise itself is not "expired": nothing to renew there, the packages are per booth.
      expect(await one('select franchise_status($1) r', [franchiseB])).toMatchObject({ state: 'active', per_booth: true, paid_until: null });
      // An admin cannot hand a booth a package by writing the date.
      await expect(db.query(`update devices set sub_until = now() + interval '1 year' where id = $1`, [device.id])).rejects.toThrow(/permission denied/);
    });
    // The other franchise is not touched.
    expect((await one(`select device_sync($1) r`, [tokenA])).subscription).toMatchObject({ state: 'active', per_booth: false, booth_until: null });
  });

  it('are ordered at the server\'s price by the franchise\'s own admin, and switch the booth on exactly once when paid', async () => {
    const device = await booth();
    let order: Row = {};
    await asUser(ANI, async () => {
      // Another franchise's admin cannot order for this booth.
      expect(await one('select sub_begin($1, $2) r', [device.id, 'bulanan'])).toEqual({ error: 'forbidden' });
    });
    await asUser(BUDI, async () => {
      expect(await one('select sub_begin($1, $2) r', [device.id, 'lama'])).toEqual({ error: 'no-plan' });
      order = await one('select sub_begin($1, $2) r', [device.id, 'bulanan']);
      expect(order).toMatchObject({ status: 'pending', plan_name: 'Bulanan', days: 30, normal: 60000, amount: 40000, device_name: device.name, qr: null });
      expect(order.invoice_no).toMatch(/^HS\d{6}[0-9A-F]{8}$/);
      expect(Date.parse(order.expires_at) - Date.parse(order.now)).toBe(60 * 60_000);
      // The dashboard reads its own orders, without DOKU's numbers or the QR; it cannot write them, nor settle one.
      expect((await rows('select invoice_no, amount, status from sub_orders')).map((row) => row.amount)).toEqual([40000]);
      await expect(db.query('select qr_content from sub_orders')).rejects.toThrow(/permission denied/);
      await expect(db.query(`update sub_orders set status = 'paid'`)).rejects.toThrow(/permission denied/);
      await expect(db.query(`select sub_settle($1, 'paid', '{}'::jsonb)`, [order.id])).rejects.toThrow(/permission denied/);
    });
    await asUser(ANI, async () => expect(await rows('select 1 from sub_orders')).toHaveLength(0));

    await service(async () => {
      // Edge Functions hand an order only to an account of its franchise.
      expect(await one('select sub_order_get($1, $2) r', [ANI, order.id])).toEqual({ error: 'not-found' });
      expect((await one('select sub_order_get($1, $2) r', [BUDI, order.id])).invoice_no).toBe(order.invoice_no);
      expect(await one('select sub_order_open($1, $2) r', [BUDI, device.id])).toBeNull();
      await db.query(`select sub_attach($1, 'DOKU-1', 'isi-qr', '{}'::jsonb)`, [order.id]);
      expect(await one('select sub_order_open($1, $2) r', [BUDI, device.id])).toMatchObject({ id: order.id, qr: 'isi-qr', provider_ref: 'DOKU-1' });
      expect(await one('select sub_order_open($1, $2) r', [ANI, device.id])).toBeNull();
      // DOKU's notification finds the order by its invoice number, on the platform's account.
      expect(await one('select payment_account($1) r', [order.invoice_no])).toEqual({ franchise_id: franchiseB, wallet: true, subscription: true });
      expect(await one(`select sub_settle_by_ref($1, 1, '{}'::jsonb) r`, [order.invoice_no])).toBeNull();
      const paid = await one(`select sub_settle_by_ref($1, 40000, '{}'::jsonb) r`, [order.invoice_no]);
      expect(paid.status).toBe('paid');
      // Paid twice over (the notification and the dashboard asking at the same moment) gives one package, not two.
      expect(await one(`select sub_settle($1, 'paid', '{}'::jsonb) r`, [order.id])).toEqual(paid);
      expect(await one(`select sub_settle($1, 'expired', '{}'::jsonb) r`, [order.id])).toEqual(paid);
    });
    const days = async () => (Date.parse((await booth()).sub_until) - Date.now()) / 86_400_000;
    expect(await days()).toBeGreaterThan(29.99);
    expect(await days()).toBeLessThan(30.01);
    expect(await sync()).toMatchObject({ state: 'active', per_booth: true });
    expect((await service(() => one(`select payment_begin($1, 'satu') r`, [tokenB]))).amount).toBe(20000);

    // A second package is added behind the first; one that ran out starts from now. An order closed as
    // expired whose money still came in is honoured.
    const again = await asUser(BUDI, () => one('select sub_begin($1, $2) r', [device.id, 'bulanan']));
    // An order is only "waiting for money" once its QRIS exists, and until it is closed: that is what the
    // dashboard asks about again when it opens.
    const open = async () => (await asUser(BUDI, () => one('select sub_overview($1) r', [franchiseB]))).open;
    expect(await open()).toEqual([]);
    await service(() => db.query(`select sub_attach($1, 'DOKU-2', 'isi-qr', '{}'::jsonb)`, [again.id]));
    expect(await open()).toEqual([device.id]);
    await service(async () => {
      expect((await one(`select sub_settle($1, 'expired', '{}'::jsonb) r`, [again.id])).status).toBe('expired');
      expect((await one(`select sub_settle($1, 'paid', '{}'::jsonb) r`, [again.id])).status).toBe('paid');
    });
    expect(await open()).toEqual([]);
    expect(await days()).toBeGreaterThan(59.99);
    expect(await days()).toBeLessThan(60.01);
    await db.query(`update devices set sub_until = now() - interval '2 hours' where id = $1`, [device.id]);
    expect((await sync()).state).toBe('expired');
    const late = await asUser(BUDI, () => one('select sub_begin($1, $2) r', [device.id, 'bulanan']));
    await service(() => one(`select sub_settle($1, 'paid', '{}'::jsonb) r`, [late.id]));
    expect(await days()).toBeGreaterThan(29.99);
    expect(await days()).toBeLessThan(30.01);
    await asUser(GINA, async () => expect(await one('select sub_begin($1, $2) r', [device.id, 'bulanan'])).toEqual({ error: 'forbidden' }));
  });

  it('go back to the franchise\'s own subscription when the platform owner switches them off, and stop with a suspended franchise', async () => {
    const device = await booth();
    await db.query(`update devices set sub_until = null where id = $1`, [device.id]);
    expect((await sync()).state).toBe('expired');
    await asUser(OWNER, () => one(`select admin_save_franchise($1, 'Booth Budi', false, null, null) r`, [franchiseB]));
    expect((await sync()).state).toBe('suspended');
    await asUser(BUDI, async () => expect(await one('select sub_begin($1, $2) r', [device.id, 'bulanan'])).toEqual({ error: 'suspended' }));
    await asUser(OWNER, () => one(`select admin_save_franchise($1, 'Booth Budi', true, null, null) r`, [franchiseB]));
    expect(await perBooth(false)).toEqual({ ok: true });
    expect(await sync()).toMatchObject({ state: 'active', per_booth: false, booth_until: null, paid_until: null, grace_days: 7 });
    // Back to the list the app starts with, for whatever runs after this.
    await db.exec(`update platform set subscription = '{}'::jsonb`);
  });
});

describe('the first superadmin', () => {
  it('is claimed once; an empty superadmin table later does not hand the platform to whoever signs in next', async () => {
    // The worst case: the owner's login is deleted, taking the superadmin row with it.
    await db.exec(`delete from auth.users where id = '${OWNER}'`).catch(() => undefined);
    await db.exec(`delete from superadmins`);
    await asUser(ANI, async () => {
      expect((await one('select whoami() r')).superadmin).toBe(false);
      expect(await one('select admin_franchises() r')).toEqual({ error: 'forbidden' });
    });
    await asUser(STRANGER, async () => {
      expect((await one('select whoami() r')).superadmin).toBe(false);
    });
    expect(await rows('select 1 from superadmins')).toHaveLength(0);
    // The owner is put back by SQL, as the README says.
    await db.exec(`insert into auth.users (id, email) values ('${OWNER}', 'pemilik@contoh.id') on conflict do nothing; insert into superadmins (user_id) values ('${OWNER}')`);
  });

  it('is never claimed on an installation that already has franchises, even if the claim was never recorded', async () => {
    await db.exec(`delete from superadmins; update platform set superadmin_claimed_at = null`);
    await asUser(STRANGER, async () => {
      expect((await one('select whoami() r')).superadmin).toBe(false);
    });
    await db.exec(`insert into superadmins (user_id) values ('${OWNER}'); update platform set superadmin_claimed_at = now()`);
  });
});

describe('deleting a franchise', () => {
  it('takes its devices, sales and admin memberships with it, and nothing else', async () => {
    await asRole('service_role', async () => {
      expect(await one('select svc_franchise_members($1) r', [franchiseB])).toEqual([BUDI]);
      expect(await one('select svc_franchise_delete($1) r', [franchiseB])).toBe(true);
      expect(await one('select svc_franchise_delete($1) r', [franchiseB])).toBe(false);
    });
    expect(await rows('select 1 from devices where franchise_id = $1', [franchiseB])).toHaveLength(0);
    expect(await rows('select 1 from members where user_id = $1', [BUDI])).toHaveLength(0);
    expect(await one(`select device_sync($1) r`, [tokenB])).toEqual({ error: 'unpaired' });
    expect((await one(`select device_sync($1) r`, [tokenA])).franchise.name).toBe('Booth Ani');
    expect(await rows('select 1 from transactions where franchise_id = $1', [franchiseA])).toHaveLength(1);
  });
});
