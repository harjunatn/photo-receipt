import { describe, expect, it } from 'vitest';
import { cameraView, viewTransform, viewWindow, WHOLE_PICTURE } from '../src/lib/cameraView';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

describe('the camera zoom of a tablet in a box', () => {
  it('keeps the whole picture until staff zoom in, and keeps what they set within bounds', () => {
    expect(cameraView(DEFAULT_SETTINGS.session)).toEqual(WHOLE_PICTURE);
    expect(cameraView({ cameraZoom: 9, cameraX: -300, cameraY: 40 })).toEqual({ zoom: 3, x: -100, y: 40 });
    expect(cameraView({ cameraZoom: 0.5, cameraX: NaN, cameraY: 0 })).toEqual({ zoom: 1, x: 0, y: 0 });
  });

  it('keeps the middle of the picture, or the part moved to, one zoom-th of each side', () => {
    expect(viewWindow(1920, 1440, WHOLE_PICTURE)).toEqual({ sx: 0, sy: 0, sw: 1920, sh: 1440 });
    expect(viewWindow(1920, 1440, { zoom: 2, x: 0, y: 0 })).toEqual({ sx: 480, sy: 360, sw: 960, sh: 720 });
    // As far right and as far up as it goes.
    expect(viewWindow(1920, 1440, { zoom: 2, x: 100, y: -100 })).toEqual({ sx: 960, sy: 0, sw: 960, sh: 720 });
    expect(viewWindow(1920, 1440, { zoom: 1.5, x: -50, y: 50 })).toEqual({ sx: 160, sy: 360, sw: 1280, sh: 960 });
  });

  it('shows the guest the same part the photo keeps, in a viewfinder of any shape', () => {
    // Where a point of the camera's picture lands in the box, after object-fit: cover and the transform.
    const land = (px: number, py: number, view: { zoom: number; x: number; y: number }, video: [number, number], box: [number, number]) => {
      const [vw, vh] = video;
      const [bw, bh] = box;
      const s = Math.max(bw / vw, bh / vh);
      const match = /translate\((-?[\d.]+)%, (-?[\d.]+)%\) scale\(([\d.]+)\)/.exec(viewTransform(view, vw / vh, bw / bh, false)!)!;
      const [tx, ty, z] = match.slice(1).map(Number);
      return [bw / 2 + (tx / 100) * bw + z * (px - vw / 2) * s, bh / 2 + (ty / 100) * bh + z * (py - vh / 2) * s];
    };
    for (const box of [
      [1200, 900],
      [600, 900],
      [1600, 600],
    ] as [number, number][]) {
      for (const view of [
        { zoom: 2, x: 100, y: -100 },
        { zoom: 1.5, x: -40, y: 70 },
      ]) {
        const part = viewWindow(1920, 1440, view);
        // The middle of the part kept is the middle of the box, as the receipt cuts each photo from its middle.
        const [x, y] = land(part.sx + part.sw / 2, part.sy + part.sh / 2, view, [1920, 1440], box);
        expect(x).toBeCloseTo(box[0] / 2, 6);
        expect(y).toBeCloseTo(box[1] / 2, 6);
      }
    }
  });

  it('mirrors the guest view after zooming it, and leaves the whole picture to the stylesheet', () => {
    expect(viewTransform(WHOLE_PICTURE, 4 / 3, 3 / 4, true)).toBeUndefined();
    expect(viewTransform({ zoom: 2, x: 100, y: 0 }, 4 / 3, 4 / 3, true)).toBe('scaleX(-1) translate(-50%, 0%) scale(2)');
  });
});
