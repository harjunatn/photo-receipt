import './packages.css';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_PLATFORM } from '../lib/cloud/shared';
import { download } from '../lib/kiosk';
import { qrShape } from '../lib/qr';
import { formatRupiah } from '../lib/settings';
import type { Device, OwnerApi } from './api';
import { bestValue, countdown, invoiceLabel, msLeft, PACKAGE_INCLUDES, untilLabel, type PackageOrder, type Plan, type PlanOffer } from './packages';
import { describe } from './ui';

/** plans → invoice → method → qr → paid; "ended" is an order that ran out of time or was refused. */
type Step = 'loading' | 'plans' | 'invoice' | 'method' | 'qr' | 'paid' | 'ended';

/** How often a waiting QRIS is asked about. */
const POLL_MS = 4000;
/** Pixels per QR module in the saved picture: big enough for any banking app to read from the gallery. */
const SAVE_SCALE = 12;

const PROMO_DATE = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const DEADLINE = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });

const Cross = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
const Tick = ({ size = 13, width = 2.6 }: { size?: number; width?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

interface Props {
  api: OwnerApi;
  device: Device;
  onClose: () => void;
  /** A package was paid: the page behind should read the booths again. */
  onPaid: () => void;
}

/**
 * Buying a package for one booth. The price and the invoice come from the server; this only walks
 * through them. Closing the window does not undo a payment: one that arrives later is still
 * recorded, and opening the window again picks a waiting QRIS back up.
 */
export function PackageDialog({ api, device, onClose, onPaid }: Props) {
  const [step, setStep] = useState<Step>('loading');
  const [offer, setOffer] = useState<PlanOffer | null>(null);
  // The order and when its answer arrived, which is what its countdown is measured from.
  const [held, setHeld] = useState<{ order: PackageOrder; at: number } | null>(null);
  const [method, setMethod] = useState<'qris' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [brand, setBrand] = useState(DEFAULT_PLATFORM.name);
  const [clock, setClock] = useState(() => Date.now());
  const box = useRef<HTMLDivElement>(null);
  const order = held?.order ?? null;

  const hold = (next: PackageOrder) => setHeld({ order: next, at: Date.now() });
  /** Where an answer about the order leads. */
  const follow = (next: PackageOrder) => {
    hold(next);
    if (next.status === 'paid') {
      setStep('paid');
      onPaid();
    } else if (next.status === 'pending') {
      setStep(next.qr ? 'qr' : 'method');
    } else {
      setStep('ended');
    }
  };

  useEffect(() => {
    let gone = false;
    void api
      .getPlatform()
      .then((platform) => !gone && setBrand(platform.name))
      .catch(() => undefined);
    void (async () => {
      // A payment still under way for this booth comes first: nobody should pay twice.
      const open = await api.resumePackage(device.id).catch(() => null);
      if (gone) return;
      if (open) return follow(open);
      try {
        const plans = await api.listPlans();
        if (!gone) setOffer(plans);
      } catch (cause) {
        if (!gone) setError(describe(cause));
      }
      if (!gone) setStep('plans');
    })();
    return () => {
      gone = true;
    };
  }, [api, device.id]);

  // The window takes the keyboard while it is open, and Escape closes it.
  useEffect(() => {
    box.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step === 'loading']);

  const counting = step === 'invoice' || step === 'method' || step === 'qr';
  useEffect(() => {
    if (!counting) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);
  const left = held ? msLeft(held.order, held.at, clock) : 0;

  // An order nobody finished in its hour: nothing was charged, so it simply starts over.
  useEffect(() => {
    if ((step === 'invoice' || step === 'method') && held && left <= 0) setStep('ended');
  }, [step, left <= 0]);

  // While the QRIS is on screen the server is asked whether it has been paid.
  useEffect(() => {
    if (step !== 'qr' || !order) return;
    let gone = false;
    const timer = setInterval(() => {
      void api
        .packageStatus(order.id)
        .then((next) => {
          if (gone) return;
          setError('');
          if (next.status !== 'pending') follow(next);
        })
        // The next round asks again; only say so, the code on screen can still be paid.
        .catch(() => !gone && setError('Belum bisa memeriksa pembayaran (internet?). Dicoba lagi otomatis.'));
    }, POLL_MS);
    return () => {
      gone = true;
      clearInterval(timer);
    };
  }, [step, order?.id]);

  const pick = async (plan: Plan) => {
    setBusy(true);
    setError('');
    try {
      hold(await api.beginPackage(device.id, plan.id));
      setMethod(null);
      setStep('invoice');
    } catch (cause) {
      setError(describe(cause));
    }
    setBusy(false);
  };

  const pay = async () => {
    if (!order) return;
    setBusy(true);
    setError('');
    try {
      follow(await api.payPackage(order.id));
    } catch (cause) {
      setError(describe(cause));
    }
    setBusy(false);
  };

  const again = async () => {
    setHeld(null);
    setError('');
    setStep('loading');
    try {
      setOffer(await api.listPlans());
    } catch (cause) {
      setError(describe(cause));
    }
    setStep('plans');
  };

  const shape = useMemo(() => (order?.qr ? qrShape(order.qr) : null), [order?.qr]);
  const saveQr = () => {
    if (!shape || !order) return;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = shape.size * SAVE_SCALE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(SAVE_SCALE, SAVE_SCALE);
    ctx.fillStyle = '#000';
    ctx.fill(new Path2D(shape.path));
    canvas.toBlob((blob) => blob && download(`qris-${order.invoice_no}.png`, blob), 'image/png');
  };

  const best = offer ? bestValue(offer.plans) : null;
  const close = (
    <button class="pk-close" aria-label="Tutup" onClick={onClose}>
      <Cross />
    </button>
  );
  const problem = error && (
    <p class="pk-error" role="alert">
      {error}
    </p>
  );
  const width = step === 'plans' ? 'wide' : step === 'invoice' || step === 'paid' || step === 'ended' || step === 'loading' ? 'narrow' : '';
  const label = { loading: 'Paket langganan', plans: 'Pilih paket langganan', invoice: 'Keterangan invoice', method: 'Pilih metode pembayaran', qr: 'Bayar dengan QRIS', paid: 'Pembayaran diterima', ended: 'Pesanan berakhir' }[step];

  return (
    <div class="pk-overlay">
      <div class={`pk ${width}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={box}>
        {step === 'loading' && (
          <>
            <div class="pk-head plain">
              <div class="pk-title">Paket untuk {device.name}</div>
              {close}
            </div>
            <div class="pk-loading">
              <div class="spinner" />
            </div>
          </>
        )}

        {step === 'plans' && (
          <>
            <div class="pk-head">
              <div>
                <div class="pk-title">Aktifkan — {device.name}</div>
                <div class="pk-sub">Langganan berlaku untuk booth ini saja · {api.franchise.name}</div>
              </div>
              {close}
            </div>
            <div class="pk-body">
              {problem}
              {offer && offer.plans.length === 0 && <p class="pk-note">Belum ada paket yang dijual. Hubungi pemilik platform.</p>}
              <div class="pk-plans">
                {offer?.plans.map((plan) => (
                  <button key={plan.id} class={`pk-plan ${plan.id === best ? 'best' : ''}`} disabled={busy} onClick={() => void pick(plan)}>
                    <div class="pk-plan-name">
                      <span>{plan.name}</span>
                      {plan.id === best && <span class="pk-best">BEST VALUE</span>}
                    </div>
                    <div class="pk-old">{plan.price < plan.normal ? formatRupiah(plan.normal) : ''}</div>
                    <div class="pk-price">{formatRupiah(plan.price)}</div>
                  </button>
                ))}
              </div>
              <div>
                <div class="pk-label">Semua paket sudah termasuk</div>
                <ul class="pk-includes">
                  {PACKAGE_INCLUDES.map((item) => (
                    <li key={item}>
                      <Tick />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <div class="pk-foot">
              {offer?.promo ? (
                <span class="pk-promo">{offer.promo_until ? `Promo s/d ${PROMO_DATE.format(new Date(`${offer.promo_until}T00:00:00Z`))}` : 'Harga promo'}</span>
              ) : (
                <span />
              )}
              <span>{busy ? 'Membuat invoice…' : 'Ketuk salah satu paket untuk lanjut'}</span>
            </div>
          </>
        )}

        {step === 'invoice' && order && (
          <>
            <div class="pk-top">
              <div>
                Langganan — {order.device_name} · {order.plan_name}
              </div>
              <div class="pk-amount">{formatRupiah(order.amount)}</div>
              <div class="pk-badge">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M7 3h10v18l-2.5-1.5L12 21l-2.5-1.5L7 21z" />
                  <path d="M10 8h4M10 12h4" />
                </svg>
              </div>
            </div>
            <div class="pk-body">
              <dl class="pk-rows boxed">
                <div>
                  <dt>No. invoice</dt>
                  <dd>{invoiceLabel(order.invoice_no)}</dd>
                </div>
                <div>
                  <dt>Booth</dt>
                  <dd>
                    {order.device_name} · {order.device_code}
                  </dd>
                </div>
                <div>
                  <dt>Paket</dt>
                  <dd>{order.plan_name}</dd>
                </div>
                <div>
                  <dt>Masa aktif</dt>
                  <dd>{order.days} hari</dd>
                </div>
                {order.amount < order.normal && (
                  <div>
                    <dt>Harga normal</dt>
                    <dd class="struck">{formatRupiah(order.normal)}</dd>
                  </div>
                )}
                <div class="total">
                  <dt>Total</dt>
                  <dd>{formatRupiah(order.amount)}</dd>
                </div>
              </dl>
              <button class="pk-btn" onClick={() => setStep('method')}>
                Lanjut ke pembayaran
              </button>
              <button class="pk-btn ghost" onClick={() => void again()}>
                Ganti paket
              </button>
            </div>
          </>
        )}

        {step === 'method' && order && held && (
          <>
            <div class="pk-head middle">
              <div class="pk-brand">
                <i>
                  {brand
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((word) => word[0] ?? '')
                    .join('')
                    .toUpperCase()}
                </i>
                {brand}
              </div>
              {close}
            </div>
            <div class="pk-body">
              <div>
                <div class="pk-order">Nomor Pesanan {invoiceLabel(order.invoice_no)}</div>
                <div class="pk-amount">{formatRupiah(order.amount)}</div>
              </div>
              <dl class="pk-rows plain">
                <div>
                  <dt>Bayar sebelum</dt>
                  <dd>{DEADLINE.format(held.at + Date.parse(order.expires_at) - Date.parse(order.now))}</dd>
                </div>
                <div>
                  <dt>Kedaluwarsa dalam</dt>
                  <dd>{countdown(left)}</dd>
                </div>
                <div>
                  <dt>Subtotal</dt>
                  <dd>{formatRupiah(order.amount)}</dd>
                </div>
                <div>
                  <dt>Biaya layanan</dt>
                  <dd>—</dd>
                </div>
                <div class="total">
                  <dt>Total bayar</dt>
                  <dd>{formatRupiah(order.amount)}</dd>
                </div>
              </dl>
              <div class="pk-heading">Metode pembayaran</div>
              <div class="pk-methods">
                <button class={`pk-method ${method === 'qris' ? 'on' : ''}`} aria-pressed={method === 'qris'} onClick={() => setMethod('qris')}>
                  <span class="pk-qris-mark">QRIS</span>
                  <b>QRIS</b>
                  <small>Semua bank &amp; e-wallet</small>
                </button>
              </div>
              {problem}
              <button class="pk-btn" disabled={method === null || busy} onClick={() => void pay()}>
                {busy ? 'Membuat kode QRIS…' : method === null ? 'Pilih metode pembayaran' : 'Lanjutkan pembayaran'}
              </button>
              <p class="pk-note">Pembayaran diproses lewat DOKU. Langganan aktif otomatis setelah pembayaran terkonfirmasi.</p>
            </div>
          </>
        )}

        {step === 'qr' && order && (
          <>
            <div class="pk-head plain">
              <div>
                <div class="pk-order">Nomor Pesanan {invoiceLabel(order.invoice_no)}</div>
                <div class="pk-amount small">{formatRupiah(order.amount)}</div>
              </div>
              {close}
            </div>
            <div class="pk-qr">
              <div class="pk-qr-state">
                <b>Menunggu pembayaran</b>
                <span>Kedaluwarsa {countdown(left)}</span>
              </div>
              <div class="pk-qr-code">
                {shape ? (
                  <svg viewBox={`0 0 ${shape.size} ${shape.size}`} shape-rendering="crispEdges" role="img" aria-label="Kode QRIS untuk dipindai">
                    <path d={shape.path} fill="#0b1210" />
                  </svg>
                ) : (
                  <p class="pk-error">Kode QRIS tidak bisa digambar. Tutup jendela ini lalu coba lagi.</p>
                )}
              </div>
              <div class="pk-qr-banks">
                Bisa dibayar lewat m-banking atau e-wallet yang mendukung QRIS
                <b>BCA · Mandiri · BNI · BRI · GoPay · OVO · DANA · ShopeePay</b>
              </div>
            </div>
            <div class="pk-body">
              {api.demo && <p class="pk-note">Mode contoh: kode ini tidak bisa dibayar. Pembayaran dianggap masuk setelah beberapa detik.</p>}
              {problem}
              <div>
                <div class="pk-heading">Cara membayar</div>
                <ol class="pk-steps">
                  <li>Buka aplikasi m-banking atau e-wallet yang mendukung QRIS.</li>
                  <li>Pindai kode QR di atas. Kalau dibuka di HP yang sama, simpan QRIS dulu lalu unggah dari galeri.</li>
                  <li>Cek nama penjual dan nominal, lalu selesaikan pembayaran.</li>
                </ol>
              </div>
              <button class="pk-btn light" disabled={!shape} onClick={saveQr}>
                Simpan QRIS ke Galeri
              </button>
              <p class="pk-note">Jendela ini boleh ditutup: pembayaran yang masuk tetap tercatat dan booth langsung aktif.</p>
            </div>
          </>
        )}

        {step === 'paid' && order && (
          <>
            <div class="pk-top">
              <div class="pk-badge">
                <Tick size={30} width={2.4} />
              </div>
              <div class="pk-amount small">Pembayaran diterima</div>
              <div>
                Paket {order.plan_name} untuk {order.device_name}
                {order.until ? ` aktif sampai ${untilLabel(order.until, Date.now())}.` : ' sudah dibayar.'}
              </div>
            </div>
            <div class="pk-body">
              <dl class="pk-rows boxed">
                <div>
                  <dt>No. invoice</dt>
                  <dd>{invoiceLabel(order.invoice_no)}</dd>
                </div>
                <div class="total">
                  <dt>Dibayar</dt>
                  <dd>{formatRupiah(order.amount)}</dd>
                </div>
              </dl>
              <p class="pk-note">Tablet booth mengikutinya dalam satu-dua menit. Supaya langsung: di tablet, ⚙ → Sambungan → Sinkronkan sekarang.</p>
              <button class="pk-btn" onClick={onClose}>
                Selesai
              </button>
            </div>
          </>
        )}

        {step === 'ended' && (
          <>
            <div class="pk-top">
              <div class="pk-badge wait">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 2" />
                </svg>
              </div>
              <div class="pk-amount small">{order?.status === 'failed' ? 'Pembayaran tidak jadi' : 'Waktu pembayaran habis'}</div>
              <div>
                {order?.status === 'failed'
                  ? 'Kode QRIS pesanan ini tidak bisa dipakai. Tidak ada yang ditagih.'
                  : 'Pesanan ini sudah lewat batas waktunya dan tidak ada yang ditagih.'}{' '}
                Pilih paket lagi untuk membuat pesanan baru.
              </div>
            </div>
            <div class="pk-body">
              <button class="pk-btn" onClick={() => void again()}>
                Pilih paket lagi
              </button>
              <button class="pk-btn ghost" onClick={onClose}>
                Tutup
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
