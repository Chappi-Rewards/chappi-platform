'use client';
import Link from 'next/link';
import { useState } from 'react';
import { formatDate, formatNaira } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  StateView,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import { useLoad } from './load.js';
import type { RestockOrder } from './orders.js';
import { usePortal } from './portal.js';
import { page } from './styles.js';

// Accepted orders waiting to leave, then orders on the way, by delivery window.
export function Deliveries() {
  const t = useT();
  const language = useLanguage();
  const { orders } = usePortal();
  const [problem, setProblem] = useState<string | null>(null);
  const load = useLoad(async () => {
    const [ready, out] = await Promise.all([
      orders.list('accepted'),
      orders.list('dispatched'),
    ]);
    return ready && out ? { ready, out } : null;
  });
  const byWindow = (a: RestockOrder, b: RestockOrder) =>
    (a.deliveryWindow?.from ?? '').localeCompare(b.deliveryWindow?.from ?? '');
  const send = async (o: RestockOrder) => {
    const done = await orders.dispatch(o.id);
    if (!done) return setProblem(t('state.error'));
    setProblem(null);
    await load.reload();
  };
  const when = (o: RestockOrder) =>
    o.deliveryWindow
      ? t('dist.order.window', {
          day: formatDate(o.deliveryWindow.from, language),
          from: formatDate(o.deliveryWindow.from, language, 'time'),
          to: formatDate(o.deliveryWindow.to, language, 'time'),
        })
      : '';
  const row = (o: RestockOrder, action: boolean) => (
    <div key={o.id} style={page.item}>
      <Link href={`/orders/view/?id=${o.id}`} style={page.link}>
        <div style={page.spread}>
          <p style={page.body}>{o.storeName}</p>
          <p style={page.body}>{formatNaira(o.totalKobo)}</p>
        </div>
        <p style={page.muted}>{when(o)}</p>
      </Link>
      {action ? (
        <Button
          label={t('dist.deliveries.send')}
          kind="secondary"
          onPress={() => send(o)}
          fullWidth
        />
      ) : null}
    </div>
  );
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const { ready, out } = load.data;
  return (
    <>
      <h1 style={page.title}>{t('dist.deliveries.title')}</h1>
      {problem ? <p style={page.body}>{problem}</p> : null}
      <h2 style={page.heading}>{t('dist.deliveries.ready')}</h2>
      {ready.length === 0 ? (
        <p style={page.muted}>{t('dist.deliveries.noneReady')}</p>
      ) : (
        [...ready].sort(byWindow).map((o) => row(o, true))
      )}
      <h2 style={page.heading}>{t('dist.deliveries.out')}</h2>
      {out.length === 0 ? (
        <p style={page.muted}>{t('dist.deliveries.noneOut')}</p>
      ) : (
        [...out].sort(byWindow).map((o) => row(o, false))
      )}
      <p style={page.muted}>{t('dist.deliveries.note')}</p>
    </>
  );
}
