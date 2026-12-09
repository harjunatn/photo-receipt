import '@fontsource/space-mono/latin-400.css';
import '@fontsource/space-mono/latin-700.css';
// The newspaper page's headline.
import '@fontsource/anton/latin-400.css';
import './styles.css';
import './theme.css';
import { render } from 'preact';
import { App } from './app';
import { startCloudSync } from './lib/cloud/device';
import { keepScreenAwake, persistStorage } from './lib/kiosk';
import { printer } from './lib/printer/manager';
import { startCustomFrames } from './lib/receipt/customStore';
import { registerServiceWorker } from './lib/update';
import { PREVIEW_ADDRESS } from './lib/welcome';

const root = document.getElementById('app')!;

/** One address serves three apps: the booth, the owner's dashboard, and the guest's download page. */
type Mode = 'booth' | 'dashboard' | 'share' | 'preview';
// "#finance" is the dashboard too: the page finance staff sign in at, where they only get the payouts.
// "?pratinjau=sambutan" is the dashboard's preview of a franchise's welcome screen, shown inside the dashboard.
const modeOf = (hash: string): Mode =>
  hash.startsWith('#dashboard') || hash.startsWith('#finance')
    ? 'dashboard'
    : hash.startsWith('#s/')
      ? 'share'
      : location.search === PREVIEW_ADDRESS
        ? 'preview'
        : 'booth';
const mode = modeOf(location.hash);

window.addEventListener('hashchange', () => {
  if (modeOf(location.hash) !== mode) location.reload();
});

function startBooth(): void {
  // Switches on the tablet's own theme; the dashboard and the guest download page keep theirs.
  document.documentElement.classList.add('booth');
  // A long press must not open the browser's context menu on a public kiosk.
  document.addEventListener('contextmenu', (event) => event.preventDefault());

  // Android's back gesture would otherwise leave the booth; keep one history entry in front of it.
  history.pushState(null, '', location.href);
  window.addEventListener('popstate', () => history.pushState(null, '', location.href));

  keepScreenAwake();
  void persistStorage();
  // Picks the printer back up after a reload, when the browser still has permission for it.
  void printer.reconnect();
  // The franchise's own frames: from the tablet's store first, then whatever the server has newer.
  startCustomFrames();
  startCloudSync();

  render(<App />, root);
}

if (mode === 'dashboard') {
  // Loaded on demand, so the booth's tablets never run the dashboard's code.
  // "dashboard" switches on the owner's dark theme; the guest download page keeps the booth's look.
  document.documentElement.classList.add('dash-page', 'dashboard');
  void import('./dashboard/Dashboard').then(({ Dashboard }) => render(<Dashboard />, root));
} else if (mode === 'share') {
  // A guest's phone: just the download page, nothing of the booth, and no offline copy of the app.
  document.documentElement.classList.add('dash-page');
  void import('./share/SharePage').then(({ SharePage }) => render(<SharePage />, root));
} else if (mode === 'preview') {
  // The booth's look, but none of its work: no printer, no syncing, nothing kept in this browser.
  document.documentElement.classList.add('booth');
  void import('./screens/WelcomePreview').then(({ WelcomePreview }) => render(<WelcomePreview />, root));
} else {
  startBooth();
}

if (import.meta.env.PROD && mode !== 'share' && mode !== 'preview') registerServiceWorker();
