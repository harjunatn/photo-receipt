import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseApi, type Account } from '../src/dashboard/api';
import { completeOutlet, outletFromSettings, type OutletConfig } from '../src/lib/cloud/shared';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

const FID = '0b6c0000-0000-4000-8000-000000000001';
const FOLDER = `welcome/${FID}`;
const PUBLIC = 'https://contoh.supabase.co/storage/v1/object/public/media/';
const HOUR = 60 * 60_000;

/** The project as the dashboard sees it: the franchise's saved settings, its welcome folder, and the database's clock. */
function fakeProject() {
  let now = Date.parse('2026-12-10T10:00:00Z');
  /** Path → when it was stored, by the server's clock. */
  const files = new Map<string, number>();
  let saved: { welcome?: { media?: string } } = {};
  const folder = {
    upload: async (path: string) => {
      // As the database's policy: a ninth file in a franchise's welcome folder is refused.
      if ([...files.keys()].filter((name) => name.startsWith(`${FOLDER}/`)).length >= 8) {
        return { data: null, error: { message: 'new row violates row-level security policy' } };
      }
      files.set(path, now);
      return { data: { path }, error: null };
    },
    list: async (inside: string, options?: { search?: string }) => ({
      data: [...files]
        .filter(([path]) => path.startsWith(`${inside}/`) && (!options?.search || path.includes(options.search)))
        .map(([path, made]) => ({ id: path, name: path.slice(inside.length + 1), created_at: new Date(made).toISOString() })),
      error: null,
    }),
    remove: async (paths: string[]) => {
      for (const path of paths) files.delete(path);
      return { data: [], error: null };
    },
    getPublicUrl: (path: string) => ({ data: { publicUrl: PUBLIC + path } }),
  };
  const db = {
    storage: { from: () => folder },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { config: saved }, error: null }) }) }) }),
    rpc: async (name: string, args?: { p_config?: typeof saved }) => {
      if (name === 'server_now') return { data: new Date(now).toISOString(), error: null };
      if (name === 'save_outlet') {
        saved = structuredClone(args?.p_config ?? {});
        return { data: { ok: true }, error: null };
      }
      return { data: null, error: { message: `not expected: ${name}` } };
    },
  };
  const account: Account = { email: 'admin@contoh.id', superadmin: false, finance: false, group: false, franchise: { id: FID, name: 'Booth' }, mustChangePassword: false };
  return {
    api: createSupabaseApi(db as unknown as SupabaseClient, account, { id: FID, name: 'Booth' }),
    /** A file stored `ago` milliseconds before now; returns its public address. */
    put(name: string, ago = 0) {
      files.set(`${FOLDER}/${name}`, now - ago);
      return PUBLIC + `${FOLDER}/${name}`;
    },
    has: (address: string) => files.has(address.slice(PUBLIC.length)),
    names: () => [...files.keys()].map((path) => path.slice(FOLDER.length + 1)).sort(),
    /** Another tab or admin saves this file as the welcome screen's. */
    saveElsewhere(address: string) {
      saved = { welcome: { media: address } };
    },
    savedMedia: () => saved.welcome?.media,
    later: (ms: number) => {
      now += ms;
    },
    now: () => now,
  };
}

const picture = () => new File(['gambar'], 'latar.jpg', { type: 'image/jpeg' });

function outletWith(background: OutletConfig['welcome']['background'], media: string): OutletConfig {
  const outlet = completeOutlet({}, outletFromSettings(DEFAULT_SETTINGS));
  return { ...outlet, welcome: { ...outlet.welcome, background, media } };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('welcome screen files in the dashboard', () => {
  it('removes a try replaced before it was saved, but never a file the saved settings use', async () => {
    const project = fakeProject();
    const saved = project.put('tersimpan.jpg', 2 * HOUR);
    project.saveElsewhere(saved);
    // Replacing the saved file with a try removes nothing: the saved one is the settings' until they are saved.
    const first = await project.api.uploadWelcomeMedia(picture(), saved);
    expect(project.has(saved)).toBe(true);
    // A second try in place of the first: the first goes at once.
    const second = await project.api.uploadWelcomeMedia(picture(), first);
    expect(project.has(first)).toBe(false);
    // The save of the second went through, but this page never heard back: it is not removed as a mere try.
    project.saveElsewhere(second);
    await project.api.uploadWelcomeMedia(picture(), second);
    expect(project.has(second)).toBe(true);
  });

  it('keeps the file saved from another page when an older page throws its changes away', async () => {
    const project = fakeProject();
    // This page loaded X. Since then, another page saved Y, two hours ago.
    const x = project.put('x.jpg', 3 * HOUR);
    const y = project.put('y.jpg', 2 * HOUR);
    project.saveElsewhere(y);
    const tried = await project.api.uploadWelcomeMedia(picture(), x);
    await project.api.tidyWelcomeMedia(x);
    expect(project.has(y)).toBe(true);
    expect(project.has(x)).toBe(true);
    expect(project.has(tried)).toBe(false);
  });

  it("judges a file's age by the server's clock, not by a computer whose clock is off", async () => {
    const project = fakeProject();
    const saved = project.put('tersimpan.jpg', 5 * HOUR);
    project.saveElsewhere(saved);
    // Another admin's try, half an hour old, that they may still save; and a try left two hours ago.
    const recent = project.put('baru.jpg', HOUR / 2);
    const forgotten = project.put('lama.jpg', 2 * HOUR);
    // This computer's clock runs three hours fast.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(project.now() + 3 * HOUR);
    await project.api.tidyWelcomeMedia(saved);
    expect(project.has(recent)).toBe(true);
    expect(project.has(forgotten)).toBe(false);
    expect(project.has(saved)).toBe(true);
  });

  it('removes the file replaced by a save, and the tries that were not used', async () => {
    const project = fakeProject();
    const before = project.put('lama.jpg', 10 * 60_000);
    project.saveElsewhere(before);
    const tried = await project.api.uploadWelcomeMedia(picture(), before);
    const chosen = await project.api.uploadWelcomeMedia(picture(), tried);
    await project.api.saveOutlet(outletWith('image', chosen));
    await project.api.tidyWelcomeMedia(chosen, before);
    expect(project.names()).toEqual([chosen.slice(chosen.lastIndexOf('/') + 1)]);
  });

  it('never saves a welcome screen showing a file that is gone', async () => {
    const project = fakeProject();
    const gone = PUBLIC + `${FOLDER}/hilang.jpg`;
    await expect(project.api.saveOutlet(outletWith('image', gone))).rejects.toThrow(/sudah tidak ada/);
    expect(project.savedMedia()).toBeUndefined();
    // Kept only to go back to it: dropped, and the rest is saved.
    await project.api.saveOutlet(outletWith('color', gone));
    expect(project.savedMedia()).toBe('');
    const there = project.put('ada.jpg');
    await project.api.saveOutlet(outletWith('image', there));
    expect(project.savedMedia()).toBe(there);
  });
});

describe('welcome screen files when something went wrong elsewhere', () => {
  it('never holds up a save when the saved file itself was removed (in Supabase, say)', async () => {
    const project = fakeProject();
    const removed = PUBLIC + `${FOLDER}/dihapus.jpg`;
    project.saveElsewhere(removed);
    // Only a price changed on this page: the welcome screen goes as it is saved, without the file that is gone.
    await project.api.saveOutlet(outletWith('image', removed));
    expect(project.savedMedia()).toBe('');
  });

  it('makes room by itself when the folder is full of tries left by pages closed long ago', async () => {
    const project = fakeProject();
    const saved = project.put('tersimpan.jpg', 5 * HOUR);
    project.saveElsewhere(saved);
    for (let i = 0; i < 7; i++) project.put(`lama-${i}.jpg`, 2 * HOUR);
    const added = await project.api.uploadWelcomeMedia(picture(), saved);
    expect(project.names()).toEqual([added.slice(added.lastIndexOf('/') + 1), 'tersimpan.jpg'].sort());
  });

  it('says when to try again while the folder is full of recent tries', async () => {
    const project = fakeProject();
    const saved = project.put('tersimpan.jpg', 5 * HOUR);
    project.saveElsewhere(saved);
    for (let i = 0; i < 7; i++) project.put(`baru-${i}.jpg`, 10 * 60_000);
    await expect(project.api.uploadWelcomeMedia(picture(), saved)).rejects.toThrow(/setelah satu jam/);
    expect(project.names()).toHaveLength(8);
  });
});
