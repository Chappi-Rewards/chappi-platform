'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  RESTOCK_ROUTING_FEE_BPS,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../packages/config/params.js';
import {
  formatBps,
  formatCount,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import type { PriceProblem, Product, SupplierOffer } from './desk.js';
import type { MessageKey } from '../../../packages/i18n/src/index.mjs';
import { useLoad } from './load.js';
import { usePortal } from './portal.js';
import { page } from './styles.js';

const MENU = [
  { href: '/more/prices/', key: 'dist.more.prices' },
  { href: '/more/offers/', key: 'dist.more.offers' },
  { href: '/more/reps/', key: 'dist.more.reps' },
  { href: '/more/about/', key: 'dist.more.about' },
] as const;

export function MoreMenu() {
  const t = useT();
  const router = useRouter();
  const { session, changed } = usePortal();
  return (
    <>
      <h1 style={page.title}>{t('dist.more.title')}</h1>
      <p style={page.muted}>{session.me?.name}</p>
      {MENU.map((m) => (
        <Link key={m.href} href={m.href} style={page.item}>
          <p style={page.body}>{t(m.key)}</p>
        </Link>
      ))}
      <Button
        label={t('dist.more.signOut')}
        kind="quiet"
        onPress={() => {
          session.signOut();
          changed();
          router.replace('/orders');
        }}
        fullWidth
      />
    </>
  );
}

function PriceEditor({
  product,
  offer,
  onSaved,
}: {
  product: Product;
  offer?: SupplierOffer;
  onSaved: (offer: SupplierOffer) => void;
}) {
  const t = useT();
  const { desk } = usePortal();
  const [price, setPrice] = useState(
    offer ? String(offer.priceKobo / 100) : '',
  );
  const [minimum, setMinimum] = useState(
    offer ? String(offer.minimumQuantity) : '1',
  );
  const [problem, setProblem] = useState<PriceProblem | null>(null);
  const save = async () => {
    const done = await desk.setOffer(product.id, price, minimum);
    if (typeof done === 'string') return setProblem(done);
    setProblem(null);
    onSaved(done);
  };
  return (
    <Card title={`${product.name}, ${product.size}`}>
      <Field
        label={t('dist.prices.price')}
        value={price}
        onChange={setPrice}
        inputMode="numeric"
        error={
          problem === 'invalid_price'
            ? t('dist.prices.invalidPrice')
            : undefined
        }
      />
      <Field
        label={t('dist.prices.minimum')}
        value={minimum}
        onChange={setMinimum}
        inputMode="numeric"
        error={
          problem === 'invalid_minimum'
            ? t('dist.prices.invalidMinimum')
            : undefined
        }
      />
      <p style={page.muted}>{t('dist.prices.applies')}</p>
      {problem === 'error' ? <p style={page.body}>{t('state.error')}</p> : null}
      <Button label={t('dist.prices.save')} onPress={save} fullWidth />
    </Card>
  );
}

export function PriceList() {
  const t = useT();
  const { desk } = usePortal();
  const load = useLoad(() => desk.offers());
  const [editing, setEditing] = useState<Product | null>(null);
  const [words, setWords] = useState('');
  const [found, setFound] = useState<Product[] | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const offers = load.data;
  const saved = (offer: SupplierOffer) => {
    load.set([
      offer,
      ...offers.filter((o) => o.product.id !== offer.product.id),
    ]);
    setEditing(null);
    setFound(null);
    setWords('');
  };
  const search = async () => {
    const result = await desk.findProducts(words);
    setSearchFailed(result === null);
    setFound(result);
  };
  return (
    <>
      <h1 style={page.title}>{t('dist.prices.title')}</h1>
      {editing ? (
        <PriceEditor
          product={editing}
          offer={offers.find((o) => o.product.id === editing.id)}
          onSaved={saved}
        />
      ) : null}
      <Card title={t('dist.prices.add')}>
        <Field
          label={t('dist.prices.search')}
          value={words}
          onChange={setWords}
        />
        <Button
          label={t('dist.prices.find')}
          kind="secondary"
          onPress={search}
          fullWidth
        />
        {searchFailed ? <p style={page.body}>{t('state.error')}</p> : null}
        {found && found.length === 0 ? (
          <p style={page.muted}>{t('dist.prices.noMatch')}</p>
        ) : null}
        {(found ?? [])
          .filter((p) => p.status === 'live')
          .map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setEditing(p)}
              style={page.option}
            >
              {`${p.name}, ${p.size}`}
            </button>
          ))}
      </Card>
      {offers.length === 0 ? <StateView status="empty" /> : null}
      {offers.map((o) => (
        <button
          key={o.product.id}
          type="button"
          onClick={() => setEditing(o.product)}
          style={page.item}
        >
          <div style={page.spread}>
            <p style={page.body}>{`${o.product.name}, ${o.product.size}`}</p>
            <p style={page.body}>{formatNaira(o.priceKobo)}</p>
          </div>
          <p style={page.muted}>
            {t('dist.prices.minimumLine', {
              count: o.minimumQuantity,
            })}
          </p>
        </button>
      ))}
    </>
  );
}

const CAMPAIGN_TONE = {
  live: 'ugu',
  scheduled: 'sky',
  paused: 'yellow',
} as const;

export function BrandOffers() {
  const t = useT();
  const language = useLanguage();
  const { desk } = usePortal();
  const load = useLoad(async () => {
    const [campaigns, offers] = await Promise.all([
      desk.campaigns(),
      desk.offers(),
    ]);
    return campaigns && offers ? { campaigns, offers } : null;
  });
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const names = new Map(
    load.data.offers.map((o) => [o.product.id, o.product.name]),
  );
  return (
    <>
      <h1 style={page.title}>{t('dist.offers.title')}</h1>
      <p style={page.muted}>{t('dist.offers.note')}</p>
      {load.data.campaigns.length === 0 ? <StateView status="empty" /> : null}
      {load.data.campaigns.map((c) => (
        <Card key={c.campaignId}>
          <div style={page.spread}>
            <p style={page.body}>{`${c.brandName}, ${c.name}`}</p>
            <Pill
              label={t(`dist.offers.${c.status}` as MessageKey)}
              tone={CAMPAIGN_TONE[c.status]}
            />
          </div>
          <p style={page.muted}>
            {t('dist.offers.dates', {
              from: formatDate(`${c.startsOn}T12:00:00Z`, language),
              to: formatDate(`${c.endsOn}T12:00:00Z`, language),
            })}
          </p>
          <p style={page.muted}>
            {c.productIds.map((id) => names.get(id) ?? id).join(', ')}
          </p>
          <p style={page.body}>
            {t('dist.offers.joined', { count: c.storesJoined })}
          </p>
        </Card>
      ))}
    </>
  );
}

export function Reps() {
  const t = useT();
  const { desk } = usePortal();
  const load = useLoad(() => desk.reps());
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  return (
    <>
      <h1 style={page.title}>{t('dist.reps.title')}</h1>
      <p style={page.muted}>
        {t('dist.reps.rule', {
          amount: formatNaira(SHOP_ACTIVATION_BONUS_KOBO),
        })}
      </p>
      {load.data.length === 0 ? <StateView status="empty" /> : null}
      {load.data.map((r) => (
        <div key={r.id} style={page.item}>
          <div style={page.spread}>
            <p style={page.body}>{r.name}</p>
            <p style={page.body}>{formatNaira(r.bonusEarnedKobo)}</p>
          </div>
          <p style={page.muted}>
            {t('dist.reps.shops', {
              count: r.shopsBrought,
              active: formatCount(r.shopsActivated),
            })}
          </p>
        </div>
      ))}
    </>
  );
}

export function About() {
  const t = useT();
  const { desk } = usePortal();
  const load = useLoad(() => desk.profile());
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const p = load.data;
  const rows: [string, string][] = [
    [t('dist.about.areas'), p.areas.join(', ')],
    [t('dist.about.categories'), p.categories.join(', ')],
    [t('dist.about.shops'), formatCount(p.storesServed)],
    [t('dist.about.delivered'), formatCount(p.ordersDelivered)],
    [t('dist.about.value'), formatNaira(p.deliveredKobo)],
    [
      t('dist.about.fillRate'),
      p.fillRateBps === null ? t('dist.about.none') : formatBps(p.fillRateBps),
    ],
    [t('dist.about.disputed'), formatCount(p.disputedOrders)],
    [
      t('dist.about.fees', { rate: formatBps(RESTOCK_ROUTING_FEE_BPS) }),
      formatNaira(p.routingFeesKobo),
    ],
  ];
  return (
    <>
      <h1 style={page.title}>{t('dist.about.title')}</h1>
      <p style={page.muted}>{t('dist.about.note', { name: p.name })}</p>
      <Card>
        {rows.map(([label, value]) => (
          <div key={label} style={page.spread}>
            <p style={page.muted}>{label}</p>
            <p style={page.body}>{value}</p>
          </div>
        ))}
      </Card>
    </>
  );
}
