import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyRemote, completeOutlet, outletFromSettings } from '../src/lib/cloud/shared';
import { DEFAULT_SETTINGS, type WelcomeSettings } from '../src/lib/settings';
import { completeWelcome, coverBox, fitsBackground, fitStart, mediaAddress, mediaKind, mergeWelcome, shownBox, startBox, startFontSize, startFromBox, startOf, touchBox, veilColor } from '../src/lib/welcome';

const VIDEO = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/latar.mp4';

describe('the welcome screen a franchise arranges', () => {
  it('is the theme as it always was until the franchise changes something', () => {
    for (const saved of [undefined, null, 'rusak', [], {}]) expect(completeWelcome(saved)).toEqual(DEFAULT_SETTINGS.welcome);
    expect(applyRemote(DEFAULT_SETTINGS, { brand: { title: 'Kopi Senja' } }, null).welcome).toEqual(DEFAULT_SETTINGS.welcome);
  });

  it('keeps what a tablet can show, and puts the default in place of anything else', () => {
    const welcome = completeWelcome({
      background: 'video',
      media: `  ${VIDEO}  `,
      color: '#1B1F3B',
      veil: 250,
      ink: 'light',
      align: 'right',
      place: 'bottom',
      label: '  Promo   akhir\npekan  ',
      button: 'x'.repeat(40),
      ribbon: false,
      prints: 'tidak',
    });
    expect(welcome).toEqual({
      background: 'video',
      media: VIDEO,
      color: '#1b1f3b',
      veil: 80,
      ink: 'light',
      align: 'right',
      place: 'bottom',
      label: 'Promo akhir pekan',
      button: 'x'.repeat(24),
      ribbon: false,
      prints: true,
      layout: 'template',
      startX: 35,
      startY: 68,
      startW: 30,
      startH: 16,
      startShown: false,
      startColor: '#0235fe',
      startInk: '#ffffff',
    });
    expect(completeWelcome({ background: 'kaca', align: 'atas', place: 'kiri', ink: 'ungu', veil: -5, color: 'merah' })).toMatchObject({
      background: 'theme',
      align: 'left',
      place: 'middle',
      ink: 'dark',
      veil: 0,
      color: DEFAULT_SETTINGS.welcome.color,
    });
    // An empty label means none; an empty button keeps its words, or there would be nothing to tap.
    expect(completeWelcome({ label: '   ', button: '  ' })).toMatchObject({ label: '', button: DEFAULT_SETTINGS.welcome.button });
  });

  it('falls back to the theme when a picture or video has no file a tablet may load', () => {
    for (const media of ['', 'javascript:alert(1)', 'http://contoh.id/latar.jpg', 'blob:http://localhost/1', 'data:image/png;base64,AAAA', `https://${'x'.repeat(600)}`, 42]) {
      expect(completeWelcome({ background: 'image', media }).background, String(media).slice(0, 30)).toBe('theme');
    }
    expect(completeWelcome({ background: 'image', media: 'http://localhost:54321/storage/latar.jpg' }).background).toBe('image');
    // A colour background needs no file; an address that cannot be loaded is dropped whatever the background.
    expect(completeWelcome({ background: 'color', color: '#000000', media: 'javascript:alert(1)' })).toMatchObject({ background: 'color', media: '' });
    // One that can is kept, so that going back to the picture in the dashboard finds it again.
    expect(completeWelcome({ background: 'color', media: VIDEO })).toMatchObject({ background: 'color', media: VIDEO });
  });

  it('never shows a video as a picture or a picture as a video', () => {
    expect(mediaKind(VIDEO)).toBe('video');
    expect(mediaKind('https://contoh.id/a/latar.WEBP?v=2')).toBe('image');
    expect(mediaKind('https://contoh.id/a/latar.gif#x')).toBe('image');
    expect(mediaKind('blob:http://localhost:5173/abc')).toBeNull();
    // The example dashboard's files, kept in the browser, say their kind after '#'; other addresses never do.
    expect(mediaKind('blob:http://localhost:5173/abc#video')).toBe('video');
    expect(mediaKind('blob:http://localhost:5173/abc#image')).toBe('image');
    expect(mediaKind('https://contoh.id/a/latar.jpg#video')).toBe('image');
    expect(fitsBackground('blob:http://localhost:5173/abc#image', 'video')).toBe(false);
    expect(fitsBackground(VIDEO, 'image')).toBe(false);
    expect(fitsBackground('blob:http://localhost:5173/abc', 'video')).toBe(true);
    // A picture background left with the video it had before is no picture at all: the theme shows.
    expect(completeWelcome({ background: 'image', media: VIDEO })).toMatchObject({ background: 'theme', media: VIDEO });
    expect(completeWelcome({ background: 'video', media: VIDEO.replace('.mp4', '.jpg') }).background).toBe('theme');
  });

  it("shows a file chosen in the dashboard's preview before it is uploaded, never on a tablet", () => {
    expect(mediaAddress('blob:http://localhost:5173/abc', true)).toBe('blob:http://localhost:5173/abc');
    expect(mediaAddress('blob:http://localhost:5173/abc')).toBe('');
    expect(completeWelcome({ background: 'image', media: 'blob:http://localhost:5173/abc' }, true).background).toBe('image');
    expect(completeOutlet({ welcome: { background: 'image', media: 'blob:http://localhost:5173/abc' } }, outletFromSettings(DEFAULT_SETTINGS), true).welcome.media).toBe(
      'blob:http://localhost:5173/abc',
    );
    expect(completeOutlet({ welcome: { background: 'image', media: 'blob:http://localhost:5173/abc' } }, outletFromSettings(DEFAULT_SETTINGS)).welcome.background).toBe('theme');
  });

  it('lays a veil over a picture or video only, lighter under dark words and darker under light ones', () => {
    expect(veilColor({ background: 'image', veil: 40, ink: 'dark' })).toBe('rgb(255 255 255 / 0.40)');
    expect(veilColor({ background: 'video', veil: 35, ink: 'light' })).toBe('rgb(0 0 0 / 0.35)');
    expect(veilColor({ background: 'video', veil: 0, ink: 'light' })).toBeNull();
    expect(veilColor({ background: 'color', veil: 50, ink: 'light' })).toBeNull();
  });

  it('reaches every tablet of the franchise with the rest of its settings, and goes back to the theme when the franchise does', () => {
    const outlet = { ...outletFromSettings(DEFAULT_SETTINGS), welcome: { ...DEFAULT_SETTINGS.welcome, background: 'video', media: VIDEO, place: 'top' } };
    const arranged = applyRemote(DEFAULT_SETTINGS, outlet, null);
    expect(arranged.welcome).toMatchObject({ background: 'video', media: VIDEO, place: 'top' });
    // Saved in the dashboard and read back, it is the same.
    expect(completeOutlet(JSON.parse(JSON.stringify(outlet)), outletFromSettings(DEFAULT_SETTINGS)).welcome).toEqual(arranged.welcome);
    expect(outletFromSettings(arranged).welcome).toEqual(arranged.welcome);
    // An outlet saved without it (an older dashboard) is the theme again, not the last arrangement kept.
    expect(applyRemote(arranged, { brand: { title: 'Kopi Senja' } }, null).welcome).toEqual(DEFAULT_SETTINGS.welcome);
    // Only the frames changed: the arrangement stays.
    expect(applyRemote(arranged, null, ['film']).welcome).toEqual(arranged.welcome);
  });
});

describe('saving the welcome screen from a page opened a while ago', () => {
  const X = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/x.jpg';
  const Y = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/y.mp4';
  const Z = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/z.gif';
  const base: WelcomeSettings = { ...DEFAULT_SETTINGS.welcome, background: 'image', media: X };
  // Saved from another page since this one loaded: a video in place of the picture, and the words moved down.
  const now: WelcomeSettings = { ...base, background: 'video', media: Y, place: 'bottom' };

  it('keeps what was saved meanwhile wherever this page changed nothing', () => {
    // Only a price was changed here, say: the welcome screen stays as it is saved now.
    expect(mergeWelcome(base, base, now)).toEqual(now);
    // The words' colour was changed here: that, over what is saved now. The replaced picture does not come back.
    expect(mergeWelcome({ ...base, ink: 'light' }, base, now)).toEqual({ ...now, ink: 'light' });
  });

  it('takes the background and its file together when this page picked a file, or a background that shows one', () => {
    expect(mergeWelcome({ ...base, media: Z }, base, now)).toEqual({ ...now, background: 'image', media: Z });
    const plain: WelcomeSettings = { ...base, background: 'theme' };
    expect(mergeWelcome({ ...plain, background: 'image' }, plain, now)).toEqual({ ...now, background: 'image', media: X });
  });

  it('keeps the file saved meanwhile as the one to go back to, when this page only switched to a colour', () => {
    expect(mergeWelcome({ ...base, background: 'color' }, base, now)).toEqual({ ...now, background: 'color', media: Y });
    // A video picked here without a file shows the theme: that is what is saved, and the other admin's file stays.
    expect(mergeWelcome({ ...base, background: 'video', media: '' }, base, now)).toEqual({ ...now, background: 'theme', media: Y });
  });

  it('never takes away the file another admin saved when this page shows no file of its own', () => {
    // Picture picked here, but no file chosen (the theme still shows), and a price changed: the other admin's video stays.
    const plain: WelcomeSettings = { ...DEFAULT_SETTINGS.welcome, background: 'theme', media: '' };
    expect(mergeWelcome({ ...plain, background: 'image' }, plain, now)).toEqual(now);
    // The colour kept its file for going back to, and this page let go of it (back to the default look, then the
    // colour again): nothing that shows changed here, so the other admin's video stays too.
    const colour: WelcomeSettings = { ...base, background: 'color' };
    expect(mergeWelcome({ ...colour, media: '' }, colour, now)).toEqual(now);
    // The same, while another admin shows the very file this page let go of: it stays, shown.
    const shownAgain: WelcomeSettings = { ...colour, background: 'image' };
    expect(mergeWelcome({ ...colour, media: '' }, colour, shownAgain)).toEqual(shownAgain);
    // Back to the default look here, while another admin put a video in: the theme, with their video to go back to.
    expect(mergeWelcome(DEFAULT_SETTINGS.welcome, base, now)).toEqual({ ...now, background: 'theme', media: Y });
  });

  it('saves exactly what the page shows when nobody else saved meanwhile', () => {
    const picked: WelcomeSettings = { ...base, background: 'video', media: Y, ink: 'light' };
    expect(mergeWelcome(picked, base, base)).toEqual(picked);
    expect(mergeWelcome({ ...base, background: 'color' }, base, base)).toEqual({ ...base, background: 'color' });
    // "Kembalikan ke tampilan bawaan": the default look, without the file (which the tidy after saving removes).
    expect(mergeWelcome(DEFAULT_SETTINGS.welcome, base, base)).toEqual(DEFAULT_SETTINGS.welcome);
    // A picture tried here, then the colour after all: kept to go back to, as the page has it.
    const tried: WelcomeSettings = { ...base, background: 'color', media: Z };
    expect(mergeWelcome(tried, base, base)).toEqual(tried);
  });
});

describe("a welcome screen of the franchise's own design", () => {
  const WIDE = { width: 1280, height: 800 };
  const UPRIGHT = { width: 800, height: 1280 };
  const DESIGN = { width: 1920, height: 1200 };

  it('needs its picture or video: without the file the template shows', () => {
    expect(completeWelcome({ layout: 'custom', background: 'video', media: VIDEO }).layout).toBe('custom');
    expect(completeWelcome({ layout: 'custom', background: 'video' }).layout).toBe('template');
    expect(completeWelcome({ layout: 'custom', background: 'color', media: VIDEO }).layout).toBe('template');
    expect(completeWelcome({ layout: 'bebas', background: 'video', media: VIDEO }).layout).toBe('template');
  });

  it('keeps the start button inside the picture, and big enough for a finger', () => {
    expect(fitStart({ x: 90, y: -5, w: 30, h: 1 })).toEqual({ x: 70, y: 0, w: 30, h: 4 });
    expect(fitStart({ x: 12.34, y: 56.78, w: 200, h: 20 })).toEqual({ x: 0, y: 56.8, w: 100, h: 20 });
    expect(fitStart({ x: 'kiri', y: null, w: NaN, h: undefined })).toEqual(startOf(DEFAULT_SETTINGS.welcome));
    const saved = completeWelcome({ layout: 'custom', background: 'video', media: VIDEO, startX: 60, startY: 70, startW: 25, startH: 12 });
    expect(startOf(saved)).toEqual({ x: 60, y: 70, w: 25, h: 12 });
  });

  it('lies on the button drawn in the picture, on a tablet on its side and on one standing up', () => {
    const area = { x: 60, y: 70, w: 25, h: 12 };
    // The same shape as the screen: the picture fills it exactly.
    const wide = coverBox(WIDE, DESIGN);
    expect(wide).toEqual({ left: 0, top: 0, width: 1280, height: 800 });
    expect(startBox(area, wide)).toEqual({ left: 768, top: 560, width: 320, height: 96 });
    // Standing up, the picture is as high as the screen and cut off left and right; the button moves with it.
    const upright = coverBox(UPRIGHT, DESIGN);
    expect(upright).toEqual({ left: -624, top: 0, width: 2048, height: 1280 });
    const box = startBox(area, upright);
    expect(box.left).toBeCloseTo(604.8);
    expect(box.top).toBeCloseTo(896);
    expect(box.width).toBeCloseTo(512);
    // What a guest can touch is the part of it on the screen.
    const touch = touchBox(area, upright, UPRIGHT);
    expect(touch.left).toBeCloseTo(604.8);
    expect(touch.width).toBeCloseTo(195.2);
  });

  it('gives the whole screen to start on when the screen cuts the button off the picture', () => {
    const upright = coverBox(UPRIGHT, DESIGN);
    expect(touchBox({ x: 80, y: 70, w: 15, h: 12 }, upright, UPRIGHT)).toEqual({ left: 0, top: 0, width: 800, height: 1280 });
  });

  it('turns a box dragged in the preview back into the same place on the picture', () => {
    const upright = coverBox(UPRIGHT, DESIGN);
    const area = { x: 40, y: 70, w: 20, h: 12 };
    expect(startFromBox(startBox(area, upright), upright)).toEqual(area);
    expect(startFromBox(startBox(area, coverBox(WIDE, DESIGN)), coverBox(WIDE, DESIGN))).toEqual(area);
  });

  it('is saved over what another admin saved meanwhile only where this page changed it', () => {
    const base = completeWelcome({ layout: 'custom', background: 'video', media: VIDEO, startX: 10, startY: 10 });
    const mine = { ...base, startX: 55 };
    const now = { ...base, startY: 80, startW: 40 };
    expect(startOf(mergeWelcome(mine, base, now))).toEqual({ x: 55, y: 80, w: 40, h: base.startH });
  });

  it('leaves the button to the design unless the franchise asks the booth to draw one, in its own words and colours', () => {
    const plain = completeWelcome({ layout: 'custom', background: 'video', media: VIDEO });
    expect([plain.startShown, plain.startColor, plain.startInk]).toEqual([false, '#0235fe', '#ffffff']);
    const drawn = completeWelcome({ layout: 'custom', background: 'video', media: VIDEO, startShown: true, startColor: '#FF0066', startInk: '#101010', button: '  Ayo   foto  ' });
    expect([drawn.startShown, drawn.startColor, drawn.startInk, drawn.button]).toEqual([true, '#ff0066', '#101010', 'Ayo foto']);
    // Only a real yes draws it, and only a colour a picker gives is taken.
    const odd = completeWelcome({ layout: 'custom', background: 'video', media: VIDEO, startShown: 'ya', startColor: 'red', startInk: 'url(x)' });
    expect([odd.startShown, odd.startColor, odd.startInk]).toEqual([false, '#0235fe', '#ffffff']);
  });

  it('keeps a button it draws wholly on the screen, where an unseen one goes with the picture over the edge', () => {
    const area = { x: 60, y: 70, w: 25, h: 12 };
    // On the screen the design was made for, it is where the picture puts it.
    expect(shownBox(area, coverBox(WIDE, DESIGN), WIDE)).toEqual(startBox(area, coverBox(WIDE, DESIGN)));
    // Standing up, the picture hangs over the right edge with the button: the button is moved back in, its size kept.
    const upright = coverBox(UPRIGHT, DESIGN);
    const box = shownBox(area, upright, UPRIGHT);
    expect(box.left).toBeCloseTo(288);
    expect(box.top).toBeCloseTo(896);
    expect(box.width).toBeCloseTo(512);
    expect(box.left + box.width).toBeLessThanOrEqual(800);
    // One wider than the screen is as wide as the screen.
    expect(shownBox({ x: 20, y: 70, w: 60, h: 12 }, upright, UPRIGHT)).toMatchObject({ left: 0, width: 800 });
  });

  it('writes on a button it draws as big as the button takes, smaller for more words', () => {
    const box = { width: 384, height: 128 };
    expect(startFontSize(box, 'Mulai')).toBe(54);
    expect(startFontSize(box, 'Mulai foto')).toBe(52);
    expect(startFontSize(box, 'Ketuk di sini untuk foto')).toBeLessThan(26);
    // Never too small to read, however small the button.
    expect(startFontSize({ width: 40, height: 20 }, 'Ketuk di sini untuk foto')).toBe(10);
  });
});

describe('the welcome file kept on the tablet', () => {
  const A = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/a.mp4';
  const B = 'https://contoh.supabase.co/storage/v1/object/public/media/welcome/0b6c/b.jpg';
  let kept: Map<string, Response>;
  let full: boolean;
  // Downloads on their way, by address: each ends when the test says so.
  let arriving: Map<string, (body: string) => void>;
  let fetches: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    kept = new Map();
    full = false;
    arriving = new Map();
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (url: string) => kept.get(url)?.clone(),
        put: async (url: string, response: Response) => {
          if (full) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
          kept.set(url, response);
        },
        keys: async () => [...kept.keys()].map((url) => ({ url })),
        delete: async (request: { url: string }) => kept.delete(request.url),
      }),
      delete: async () => {
        kept.clear();
        return true;
      },
    });
    fetches = vi.fn((url: string) => new Promise<Response>((resolve) => arriving.set(url, (body) => resolve(new Response(body)))));
    vi.stubGlobal('fetch', fetches);
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const arrive = async (url: string, body: string) => {
    await vi.waitFor(() => expect(arriving.has(url)).toBe(true));
    arriving.get(url)?.(body);
  };

  it('downloads a file once, also when the welcome screen asks again before it arrived', async () => {
    const { welcomeFile } = await import('../src/lib/welcome');
    const first = welcomeFile(A);
    // A guest finished meanwhile, and the welcome screen is back.
    const second = welcomeFile(A);
    await arrive(A, 'video');
    expect(await (await first)?.text()).toBe('video');
    expect(await (await second)?.text()).toBe('video');
    expect(fetches).toHaveBeenCalledTimes(1);
    expect([...kept.keys()]).toEqual([A]);
    // From then on, from the tablet's own copy.
    expect(await (await welcomeFile(A))?.text()).toBe('video');
    expect(fetches).toHaveBeenCalledTimes(1);
  });

  it('never lets a replaced file that arrives late push the current one out', async () => {
    const { welcomeFile } = await import('../src/lib/welcome');
    const old = welcomeFile(A);
    const current = welcomeFile(B);
    await arrive(B, 'picture');
    await current;
    await arrive(A, 'video');
    await old;
    expect([...kept.keys()]).toEqual([B]);
  });

  it('shows a file it has no room to keep, instead of downloading it again and again', async () => {
    full = true;
    const { welcomeFile } = await import('../src/lib/welcome');
    const file = welcomeFile(A);
    await arrive(A, 'video');
    expect(await (await file)?.text()).toBe('video');
    expect(kept.size).toBe(0);
  });

  it('forgets the kept file, and keeps none still on its way, when the tablet stops serving its franchise', async () => {
    const { welcomeFile, forgetWelcomeFile } = await import('../src/lib/welcome');
    const file = welcomeFile(A);
    await forgetWelcomeFile();
    await arrive(A, 'video');
    await file;
    expect(kept.size).toBe(0);
  });
});
