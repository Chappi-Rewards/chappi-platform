'use client';
import Link from 'next/link';
import { useState } from 'react';
import {
  formatBps,
  formatCount,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Card,
  Field,
  StateView,
  Table,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import type { SupplierStore } from './desk.js';
import {
  demandByProductAndArea,
  storeSellThrough,
  type Demand,
} from './figures.js';
import { useLoad } from './load.js';
import { usePortal } from './portal.js';
import { page } from './styles.js';

function useStores() {
  const { desk } = usePortal();
  return useLoad(() => desk.stores());
}

const bestSeller = (store: SupplierStore) =>
  [...store.products].sort((a, b) => b.unitsSold - a.unitsSold)[0];

export function ShopsView() {
  const t = useT();
  const load = useStores();
  const [view, setView] = useState<'shops' | 'demand'>('shops');
  const [words, setWords] = useState('');
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const stores = load.data;
  const match = words.trim().toLowerCase();
  const shown = stores.filter(
    (s) =>
      !match ||
      s.name.toLowerCase().includes(match) ||
      s.area.toLowerCase().includes(match),
  );
  return (
    <>
      <h1 style={page.title}>{t('dist.shops.title')}</h1>
      <p style={page.muted}>
        {t('dist.shops.count', { count: stores.length })}
      </p>
      <div style={page.row}>
        {(['shops', 'demand'] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            style={{ ...page.chip, ...(v === view ? page.chipOn : {}) }}
          >
            {t(v === 'shops' ? 'dist.shops.list' : 'dist.shops.demand')}
          </button>
        ))}
      </div>
      {view === 'demand' ? (
        <DemandTable stores={stores} />
      ) : (
        <>
          <Field
            label={t('dist.shops.search')}
            value={words}
            onChange={setWords}
          />
          {shown.length === 0 ? <StateView status="empty" /> : null}
          {shown.map((s) => {
            const top = bestSeller(s);
            return (
              <Link
                key={s.storeId}
                href={`/shops/view/?id=${s.storeId}`}
                style={page.item}
              >
                <div style={page.spread}>
                  <p style={page.body}>{s.name}</p>
                  <p style={page.muted}>{s.area}</p>
                </div>
                <p style={page.muted}>
                  {top
                    ? t('dist.shops.top', {
                        name: top.name,
                        sold: formatCount(top.unitsSold),
                      })
                    : t('dist.shops.noDeliveries')}
                </p>
              </Link>
            );
          })}
        </>
      )}
    </>
  );
}

function DemandTable({ stores }: { stores: SupplierStore[] }) {
  const t = useT();
  const rows = demandByProductAndArea(stores);
  return (
    <>
      <p style={page.muted}>{t('dist.demand.note')}</p>
      <Table<Demand>
        rows={rows}
        rowKey={(r) => `${r.productId}|${r.area}`}
        status={rows.length === 0 ? 'empty' : undefined}
        columns={[
          {
            key: 'product',
            header: t('dist.demand.product'),
            render: (r) => r.name,
          },
          { key: 'area', header: t('dist.demand.area'), render: (r) => r.area },
          {
            key: 'shops',
            header: t('dist.demand.shops'),
            align: 'end',
            render: (r) => formatCount(r.shops),
          },
          {
            key: 'sold',
            header: t('dist.demand.sold'),
            align: 'end',
            render: (r) => formatCount(r.unitsSold),
          },
          {
            key: 'through',
            header: t('dist.demand.sellThrough'),
            align: 'end',
            render: (r) =>
              r.sellThroughBps === null ? '' : formatBps(r.sellThroughBps),
          },
        ]}
      />
    </>
  );
}

export function ShopView({ storeId }: { storeId: string }) {
  const t = useT();
  const language = useLanguage();
  const load = useStores();
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const s = load.data.find((x) => x.storeId === storeId);
  if (!s) return <StateView status="empty" />;
  const through = storeSellThrough(s);
  return (
    <>
      <h1 style={page.title}>{s.name}</h1>
      <p style={page.muted}>
        {[s.landmark, s.area].filter(Boolean).join(', ')}
      </p>
      <Card>
        <div style={page.spread}>
          <p style={page.muted}>{t('dist.shop.delivered')}</p>
          <p style={page.body}>{formatNaira(s.deliveredKobo)}</p>
        </div>
        <div style={page.spread}>
          <p style={page.muted}>{t('dist.shop.orders')}</p>
          <p style={page.body}>{formatCount(s.orders)}</p>
        </div>
        <div style={page.spread}>
          <p style={page.muted}>{t('dist.shop.last')}</p>
          <p style={page.body}>
            {s.lastDeliveredOn
              ? formatDate(`${s.lastDeliveredOn}T12:00:00Z`, language)
              : t('dist.shop.never')}
          </p>
        </div>
        {through === null ? null : (
          <div style={page.spread}>
            <p style={page.muted}>{t('dist.demand.sellThrough')}</p>
            <p style={page.body}>{formatBps(through)}</p>
          </div>
        )}
      </Card>
      <Table
        rows={s.products}
        rowKey={(p) => p.productId}
        status={s.products.length === 0 ? 'empty' : undefined}
        columns={[
          {
            key: 'name',
            header: t('dist.demand.product'),
            render: (p) => p.name,
          },
          {
            key: 'delivered',
            header: t('dist.shop.unitsDelivered'),
            align: 'end',
            render: (p) => formatCount(p.unitsDelivered),
          },
          {
            key: 'sold',
            header: t('dist.demand.sold'),
            align: 'end',
            render: (p) => formatCount(p.unitsSold),
          },
        ]}
      />
      <p style={page.muted}>{t('dist.shop.privacy')}</p>
    </>
  );
}
