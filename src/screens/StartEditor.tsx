import { useEffect, useState } from 'preact/hooks';
import { shownBox, startBox, startFontSize, startFromBox, type Box, type StartArea } from '../lib/welcome';

/** The smallest the area can be dragged to on the preview's screen, in its pixels. */
const MIN_DRAG = 48;

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * The start area of a design of the franchise's own, as the dashboard's preview shows it: outlined, so the franchise
 * sees where guests will touch, and (with `onChange`) moved by dragging it and resized by its corner. On a tablet the
 * area is never seen. While it is dragged the preview draws it by itself; the dashboard hears of it when it is let go.
 * With `face` the booth draws the button itself: the preview shows it as guests will see it, where they will see it.
 */
export function StartEditor(props: {
  area: StartArea;
  /** Where the picture lies on the preview's screen. */
  cover: Box;
  screen: { width: number; height: number };
  onChange?: (next: StartArea) => void;
  face?: { text: string; color: string; ink: string };
}) {
  const { area, cover, screen, onChange, face } = props;
  const [live, setLive] = useState<StartArea | null>(null);
  // What was let go of has come back from the dashboard (or something else changed the area there).
  useEffect(() => setLive(null), [area.x, area.y, area.w, area.h]);
  const shown = live ?? area;
  // A drawn button is kept on the screen, as on a tablet; an unseen one lies wherever its picture puts it.
  const place = (of: StartArea) => (face ? shownBox(of, cover, screen) : startBox(of, cover));
  const box = place(shown);

  const grab = (mode: 'move' | 'size') => (event: PointerEvent) => {
    if (!onChange) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const from = { x: event.clientX, y: event.clientY };
    const start = place(shown);
    let last = shown;
    const move = (moved: PointerEvent) => {
      const dx = moved.clientX - from.x;
      const dy = moved.clientY - from.y;
      // Kept on the screen: what is dragged off it could not be dragged back.
      const next: Box =
        mode === 'move'
          ? {
              ...start,
              left: between(start.left + dx, 0, Math.max(0, screen.width - start.width)),
              top: between(start.top + dy, 0, Math.max(0, screen.height - start.height)),
            }
          : {
              ...start,
              width: between(start.width + dx, MIN_DRAG, Math.max(MIN_DRAG, screen.width - start.left)),
              height: between(start.height + dy, MIN_DRAG, Math.max(MIN_DRAG, screen.height - start.top)),
            };
      last = startFromBox(next, cover);
      setLive(last);
    };
    const done = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', done);
      handle.removeEventListener('pointercancel', done);
      if (last.x === area.x && last.y === area.y && last.w === area.w && last.h === area.h) setLive(null);
      else onChange(last);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', done);
    handle.addEventListener('pointercancel', done);
  };

  return (
    <div
      class={`attract-hot editing${face ? ' drawn' : ''}${onChange ? ' movable' : ''}${box.top < 64 ? ' high' : ''}`}
      style={{ left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` }}
      onPointerDown={grab('move')}
    >
      {face ? (
        <b class="face" style={{ background: face.color, color: face.ink, fontSize: `${startFontSize(box, face.text)}px` }}>
          {face.text}
        </b>
      ) : (
        <span>Tombol mulai</span>
      )}
      {onChange && <i class="grip" onPointerDown={grab('size')} aria-hidden="true" />}
    </div>
  );
}
