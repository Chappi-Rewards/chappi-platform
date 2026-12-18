'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDate, formatNaira } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import {
  deliveryWindows,
  feeOn,
  type RestockOrder,
  type RestockStatus,
  type Window,
} from './orders.js';
import type { MessageKey } from '../../../packages/i18n/src/index.mjs';
import { usePortal } from './portal.js';
import { page } from './styles.js';

const LANES: {
  status: RestockStatus;
  key:
    | 'dist.orders.new'
    | 'dist.orders.confirmed'
    | 'dist.orders.disputes'
    | 'dist.orders.delivered';
}[] = [
  { status: 'placed', key: 'dist.orders.new' },
  { status: 'accepted', key: 'dist.orders.confirmed' },
  { status: 'disputed', key: 'dist.orders.disputes' },
  { status: 'delivered', key: 'dist.orders.delivered' },
];
const STATUS: Record<RestockStatus, MessageKey> = {
  placed: 'dist.orders.new',
  accepted: 'dist.orders.confirmed',
  dispatched: 'dist.orders.onTheWay',
  delivered: 'dist.orders.delivered',
  disputed: 'dist.orders.disputes',
  declined: 'dist.orders.declined',
};
const PAYMENT = {
  pay_on_delivery: 'dist.orders.payOnDelivery',
  stock_credit: 'dist.orders.stockCredit',
} as const;
const WINDOW_DAYS = 2;

export function OrderInbox() {
  const t = useT();
  const { orders, session } = usePortal();
  const [lane, setLane] = useState<RestockStatus>('placed');
  const [items, setItems] = useState<RestockOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    setItems(null);
    const found = await orders.list(lane);
    setFailed(!found);
    setItems(found);
  };
  useEffect(() => {
    void load();
  }, [lane]);
  return (
    <>
      <p style={page.muted}>{session.me?.name}</p>
      <h1 style={page.title}>{t('dist.orders.title')}</h1>
      <div style={page.row}>
        {LANES.map((l) => (
          <button
            key={l.status}
            type="button"
            onClick={() => setLane(l.status)}
            style={{ ...page.chip, ...(l.status === lane ? page.chipOn : {}) }}
          >
            {t(l.key)}
          </button>
        ))}
      </div>
      {!items ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : items.length === 0 ? (
        <StateView status="empty" />
      ) : (
        items.map((o) => (
          <Link key={o.id} href={`/orders/view/?id=${o.id}`} style={page.item}>
            <div style={page.spread}>
              <p style={page.body}>
                {t('dist.orders.line', { id: o.id, shop: o.storeName })}
              </p>
              <p style={page.body}>{formatNaira(o.totalKobo)}</p>
            </div>
            <p style={page.muted}>
              {t('dist.orders.detail', {
                count: o.lines.length,
                payment: t(PAYMENT[o.payment]),
              })}
            </p>
          </Link>
        ))
      )}
    </>
  );
}

export function OrderView({ orderId }: { orderId: string }) {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { orders } = usePortal();
  const [order, setOrder] = useState<RestockOrder | null>(null);
  const [failed, setFailed] = useState(false);
  const [window, setWindow] = useState<Window | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void orders.order(orderId).then((o) => {
      setFailed(!o);
      setOrder(o);
    });
  }, [orderId]);
  if (!order) return <StateView status={failed ? 'error' : 'loading'} />;
  const o = order;
  const { feeKobo, netKobo } = feeOn(o.totalKobo);
  const accept = async () => {
    if (!window) return setProblem(t('dist.order.chooseWindow'));
    const done = await orders.accept(o.id, window);
    if (!done) return setProblem(t('state.error'));
    setOrder(done);
    setProblem(null);
  };
  const dispatch = async () => {
    const done = await orders.dispatch(o.id);
    if (!done) return setProblem(t('state.error'));
    setOrder(done);
    setProblem(null);
  };
  const decline = async () => {
    const done = await orders.decline(o.id, reason);
    if (done === 'too_short') return setProblem(t('ops.ticket.tooShort'));
    if (!done) return setProblem(t('state.error'));
    router.push('/orders');
  };
  const slot = (w: Window) =>
    t('dist.order.window', {
      day: formatDate(w.from, language),
      from: formatDate(w.from, language, 'time'),
      to: formatDate(w.to, language, 'time'),
    });
  return (
    <>
      <div style={page.spread}>
        <h1 style={page.title}>{t('dist.order.title', { id: o.id })}</h1>
        <Pill label={t(STATUS[o.status])} tone="sky" />
      </div>
      <p style={page.body}>{o.storeName}</p>
      <Card>
        {o.lines.map((l) => (
          <div key={l.productId} style={page.spread}>
            <p style={page.body}>
              {t('dist.order.item', {
                name: l.name,
                count: l.quantity,
                price: formatNaira(l.unitPriceKobo),
              })}
            </p>
            <p style={page.body}>{formatNaira(l.lineTotalKobo)}</p>
          </div>
        ))}
        <div style={page.spread}>
          <p style={page.body}>{t('dist.order.total')}</p>
          <p style={page.body}>{formatNaira(o.totalKobo)}</p>
        </div>
        <div style={page.spread}>
          <p style={page.muted}>{t('dist.order.fee')}</p>
          <p style={page.muted}>
            {t('dist.order.feeAmount', { amount: formatNaira(feeKobo) })}
          </p>
        </div>
        <div style={page.spread}>
          <p style={page.body}>{t('dist.order.receive')}</p>
          <p style={page.body}>{formatNaira(netKobo)}</p>
        </div>
        <p style={page.muted}>
          {t(
            o.payment === 'stock_credit'
              ? 'dist.order.creditNote'
              : 'dist.order.cashNote',
          )}
        </p>
      </Card>
      {o.status === 'placed' ? (
        <Card title={t('dist.order.windowTitle')}>
          <div style={page.row}>
            {deliveryWindows(new Date(), WINDOW_DAYS).map((w) => (
              <button
                key={w.from}
                type="button"
                onClick={() => setWindow(w)}
                style={{
                  ...page.chip,
                  ...(window?.from === w.from ? page.chipOn : {}),
                }}
              >
                {slot(w)}
              </button>
            ))}
          </div>
          <Button label={t('dist.order.confirm')} onPress={accept} fullWidth />
          {declining ? (
            <>
              <Field
                label={t('dist.order.why')}
                value={reason}
                onChange={setReason}
                hint={t('dist.order.whyHint')}
              />
              <Button
                label={t('dist.order.decline')}
                kind="danger"
                onPress={decline}
                fullWidth
              />
            </>
          ) : (
            <Button
              label={t('dist.order.decline')}
              kind="quiet"
              onPress={() => setDeclining(true)}
              fullWidth
            />
          )}
        </Card>
      ) : o.deliveryWindow ? (
        <p style={page.body}>
          {t('dist.order.booked', { window: slot(o.deliveryWindow) })}
        </p>
      ) : null}
      {o.status === 'accepted' ? (
        <Button
          label={t('dist.deliveries.send')}
          kind="secondary"
          onPress={dispatch}
          fullWidth
        />
      ) : null}
      {problem ? <p style={page.body}>{problem}</p> : null}
    </>
  );
}
