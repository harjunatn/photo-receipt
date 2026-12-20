import './admin.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { pairingStore } from '../lib/cloud/device';
import { printer, usePrinter } from '../lib/printer/manager';
import { useSettings } from '../lib/settings';
import { useStore } from '../lib/store';
import { Overlay, ReceiptPaper } from '../ui/components';
import { ArrowRightIcon, CameraIcon } from '../ui/icons';
import { BoothSalesTab } from './BoothSalesTab';
import { BoothTxTab } from './BoothTxTab';
import { CloudTab } from './CloudTab';
import { HistoryTab } from './HistoryTab';
import { PrinterTab } from './PrinterTab';
import { ReceiptTab } from './ReceiptTab';
import { SessionTab } from './SessionTab';
import { SummaryTab } from './SummaryTab';
import { SystemTab } from './SystemTab';

const TABS = [
  { id: 'summary', label: 'Ringkasan', view: SummaryTab },
  { id: 'sales', label: 'Dashboard', view: BoothSalesTab },
  { id: 'transactions', label: 'Transaksi', view: BoothTxTab },
  { id: 'printer', label: 'Printer', view: PrinterTab },
  { id: 'session', label: 'Sesi & Kamera', view: SessionTab },
  { id: 'receipt', label: 'Struk', view: ReceiptTab },
  { id: 'history', label: 'Riwayat', view: HistoryTab },
  { id: 'cloud', label: 'Sambungan', view: CloudTab },
  { id: 'system', label: 'Sistem', view: SystemTab },
] as const;

/** The staff-only settings area, reached from the welcome screen with the PIN. */
export function Admin({ onExit }: { onExit: () => void }) {
  // A tablet that is not paired yet can do nothing for guests, so it opens on the pairing tab.
  const [tabId, setTabId] = useState<(typeof TABS)[number]['id']>(() => (pairingStore.get() ? 'summary' : 'cloud'));
  const state = usePrinter();
  const pairing = useStore(pairingStore);
  const { platform } = useSettings();
  const tabBar = useRef<HTMLDivElement>(null);
  const View = TABS.find((tab) => tab.id === tabId)!.view;

  // A guest's last simulated print is not something the operator asked to see.
  useEffect(() => printer.dismissSimulated(), []);

  // On an upright tablet the tab bar is wider than the screen and swipes sideways; the open tab stays in sight.
  useEffect(() => {
    tabBar.current?.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tabId]);

  return (
    <div class="admin">
      <header class="admin-bar">
        <div class="admin-brand">
          <span class="brand-mark">
            <CameraIcon size={22} />
          </span>
          <div>
            {/* Which booth this is: the platform's name and, once paired, the code the dashboard knows it by. */}
            <div class="brand-sub">
              {platform.name}
              {pairing && (
                <>
                  {platform.name ? ' · ' : ''}
                  <span class="mono">{pairing.code}</span>
                </>
              )}
            </div>
            <h1>Pengaturan booth</h1>
          </div>
        </div>
        <button class="btn dark" onClick={onExit}>
          Ke layar tamu
          <ArrowRightIcon />
        </button>
      </header>
      <nav class="tabs-wrap" aria-label="Menu pengaturan">
        <div class="tabs" role="tablist" ref={tabBar}>
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={tab.id === tabId}
              class={`tab ${tab.id === tabId ? 'on' : ''}`}
              onClick={() => setTabId(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </nav>
      {/* Keyed by tab so each tab opens scrolled to its top. */}
      <div class="admin-body" key={tabId} role="tabpanel">
        <View />
      </div>

      {state.simulated && (
        <Overlay onClose={() => printer.dismissSimulated()}>
          <div class="card dialog wide">
            <span class="tag warn">Simulasi cetak — tidak ada kertas yang keluar</span>
            <div class="preview-stage snug scroll" style={{ width: '100%' }}>
              <div class="paper-sheet narrow">
                <ReceiptPaper bits={state.simulated} />
              </div>
            </div>
            <button class="btn block" onClick={() => printer.dismissSimulated()}>
              Tutup
            </button>
          </div>
        </Overlay>
      )}
    </div>
  );
}
