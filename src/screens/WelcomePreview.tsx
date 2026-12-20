import { useEffect, useState } from 'preact/hooks';
import { applyRemote } from '../lib/cloud/shared';
import { DEFAULT_SETTINGS, hasOwnAccent, type Settings } from '../lib/settings';
import { completeWelcome, PREVIEW_MESSAGE, PREVIEW_READY, PREVIEW_START, type WelcomePreviewMessage } from '../lib/welcome';
import { AttractView } from './Attract';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The settings a tablet of this franchise would have, for the preview: nothing of this browser's own booth is used or kept. */
export function previewSettings(message: Pick<WelcomePreviewMessage, 'outlet' | 'platform'>): Settings {
  const settings = applyRemote(structuredClone(DEFAULT_SETTINGS), message.outlet, null, message.platform);
  // A file chosen in the dashboard but not uploaded yet shows from this browser.
  if (isObject(message.outlet)) settings.welcome = completeWelcome(message.outlet.welcome, true);
  return settings;
}

/**
 * The welcome screen alone, for the dashboard's preview (inside a frame on the same address). It shows what the
 * dashboard sends and does nothing else: no pairing, no printer, no syncing, nothing saved in this browser.
 */
export function WelcomePreview() {
  const [shown, setShown] = useState<{ settings: Settings; title: string; editStart: boolean } | null>(null);

  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== window.parent) return;
      const data = event.data as Partial<WelcomePreviewMessage> | null;
      if (!isObject(data) || data.type !== PREVIEW_MESSAGE) return;
      const settings = previewSettings({ outlet: data.outlet, platform: data.platform });
      const franchise = typeof data.franchise === 'string' ? data.franchise : '';
      setShown({ settings, title: settings.brand.title.trim() || franchise.trim() || settings.platform.name, editStart: data.editStart === true });
    };
    window.addEventListener('message', listen);
    if (window.parent !== window) window.parent.postMessage({ type: PREVIEW_READY }, location.origin);
    return () => window.removeEventListener('message', listen);
  }, []);

  // The outlet's accent colour, as the booth sets it.
  const accent = shown?.settings.brand.accent ?? '';
  useEffect(() => {
    const style = document.documentElement.style;
    if (hasOwnAccent(accent)) style.setProperty('--accent', accent);
    else style.removeProperty('--accent');
  }, [accent]);

  if (!shown) return null;
  const { settings, title } = shown;
  const watermark = settings.platform.watermark.trim();
  return (
    <>
      <AttractView
        settings={settings}
        title={title}
        state={settings.packages.some((p) => p.active) ? 'ready' : 'no-prices'}
        printerDot="on"
        onStart={() => undefined}
        onAdmin={() => undefined}
        preview
        // The dashboard hears where the start area of a design of the franchise's own was dragged to.
        onMoveStart={shown.editStart ? (area) => window.parent.postMessage({ type: PREVIEW_START, ...area }, location.origin) : undefined}
      />
      {watermark && <div class="platform-mark">{watermark}</div>}
    </>
  );
}
