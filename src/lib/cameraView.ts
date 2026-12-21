/**
 * How far the booth zooms into its camera, and which part it keeps. For a tablet built into a box: a wide front
 * camera sees the edge of the box's opening, and the booth keeps only the part inside it. A digital zoom: the camera
 * itself is left as it is, and every picture taken from it (the guest's view, the photos, the boomerang) is cut the
 * same way.
 */
export interface CameraView {
  /** 1 (the whole picture) to MAX_CAMERA_ZOOM. */
  zoom: number;
  /**
   * Where the part kept lies in the camera's own picture (never its mirror image): -100 at its left (top) edge, 0 in
   * the middle, 100 at its right (bottom) edge.
   */
  x: number;
  y: number;
}

export const MAX_CAMERA_ZOOM = 3;
export const WHOLE_PICTURE: CameraView = { zoom: 1, x: 0, y: 0 };

const between = (value: unknown, low: number, high: number, otherwise: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : otherwise;

/** The view a tablet's settings ask for, kept within what can be shown. */
export function cameraView(session: { cameraZoom: number; cameraX: number; cameraY: number }): CameraView {
  return { zoom: between(session.cameraZoom, 1, MAX_CAMERA_ZOOM, 1), x: between(session.cameraX, -100, 100, 0), y: between(session.cameraY, -100, 100, 0) };
}

export const isWholePicture = (view: CameraView) => view.zoom <= 1;

/** The part of a picture `width` × `height` the view keeps, in its pixels. */
export function viewWindow(width: number, height: number, view: CameraView): { sx: number; sy: number; sw: number; sh: number } {
  const sw = width / view.zoom;
  const sh = height / view.zoom;
  return { sx: ((width - sw) * (1 + view.x / 100)) / 2, sy: ((height - sh) * (1 + view.y / 100)) / 2, sw, sh };
}

/**
 * The CSS transform that shows only the part kept, for a video drawn with object-fit: cover in a box: the same part
 * a photo taken now keeps, cut to the box's shape from its middle as the receipt cuts it. `videoAspect` and
 * `boxAspect` are width over height. Undefined for the whole picture, which needs none beyond the mirror.
 */
export function viewTransform(view: CameraView, videoAspect: number, boxAspect: number, mirror: boolean): string | undefined {
  if (isWholePicture(view)) return undefined;
  // Moved in percent of the box: the video drawn in it is wider (or taller) than the box when their shapes differ.
  const across = -((view.zoom - 1) * view.x) / 2 * Math.max(1, videoAspect / boxAspect);
  const down = -((view.zoom - 1) * view.y) / 2 * Math.max(1, boxAspect / videoAspect);
  const round = (value: number) => Math.round(value * 1000) / 1000 || 0;
  return `${mirror ? 'scaleX(-1) ' : ''}translate(${round(across)}%, ${round(down)}%) scale(${view.zoom})`;
}
