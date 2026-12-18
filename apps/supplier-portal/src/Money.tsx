'use client';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { RESTOCK_ROUTING_FEE_BPS } from '../../../packages/config/params.js';
import {
  formatBps,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Card,
  StateView,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import {
  monthTotals,
  months,
  payDays,
  totals,
  type Totals,
} from './figures.js';
import { lagosDate, useLoad } from './load.js';
import { usePortal } from './portal.js';
import { page } from './styles.js';

function Line({
  label,
  value,
  strong,
}: {
  label: string;
  value: ReactNode;
  strong?: boolean;
}) {
  return (
    <div style={page.spread}>
      <p style={strong ? page.body : page.muted}>{label}</p>
      <p style={strong ? page.body : page.muted}>{value}</p>
    </div>
  );
}

// The same breakdown for a pay day and for a month.
function Breakdown({ figures }: { figures: Totals }) {
  const t = useT();
  return (
    <Card>
      <Line
        label={t('dist.money.deliveries')}
        value={figures.deliveries}
        strong
      />
      <Line
        label={t('dist.money.orderValue')}
        value={formatNaira(figures.deliveredKobo)}
        strong
      />
      <Line
        label={t('dist.money.fee', {
          rate: formatBps(RESTOCK_ROUTING_FEE_BPS),
        })}
        value={t('dist.order.feeAmount', {
          amount: formatNaira(figures.routingFeeKobo),
        })}
      />
      <Line
        label={t('dist.money.byShops')}
        value={formatNaira(figures.paidByStoresKobo)}
      />
      <Line
        label={t('dist.money.byCredit')}
        value={formatNaira(figures.paidByCreditKobo)}
      />
      <Line
        label={t('dist.money.net')}
        value={formatNaira(figures.netKobo)}
        strong
      />
    </Card>
  );
}

function useSettlements() {
  const { desk } = usePortal();
  return useLoad(() => desk.settlements());
}

const WEEK_DAYS = 7;

export function MoneyView() {
  const t = useT();
  const language = useLanguage();
  const load = useSettlements();
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const today = lagosDate(new Date());
  const weekStart = lagosDate(new Date(), WEEK_DAYS - 1);
  const week = totals(
    load.data.items.filter((s) => s.paidOn >= weekStart && s.paidOn <= today),
  );
  const days = payDays(load.data.items);
  return (
    <>
      <h1 style={page.title}>{t('dist.money.title')}</h1>
      <Card>
        <p style={page.muted}>{t('dist.money.week')}</p>
        <p style={page.title}>{formatNaira(week.netKobo)}</p>
        {week.paidByCreditKobo > 0 ? (
          <p style={page.muted}>
            {t('dist.money.weekCredit', {
              amount: formatNaira(week.paidByCreditKobo),
            })}
          </p>
        ) : null}
      </Card>
      {days.length === 0 ? <StateView status="empty" /> : null}
      {days.map((d) => (
        <Link
          key={d.paidOn}
          href={`/money/day/?id=${d.paidOn}`}
          style={page.item}
        >
          <div style={page.spread}>
            <p style={page.body}>
              {formatDate(`${d.paidOn}T12:00:00Z`, language)}
            </p>
            <p style={page.body}>{formatNaira(d.netKobo)}</p>
          </div>
          <p style={page.muted}>
            {t(d.paidOn > today ? 'dist.money.due' : 'dist.money.paid', {
              count: d.deliveries,
            })}
          </p>
        </Link>
      ))}
      <Link href="/money/statement/" style={page.item}>
        <p style={page.body}>{t('dist.money.statement')}</p>
      </Link>
    </>
  );
}

export function PayDayView({ day }: { day: string }) {
  const t = useT();
  const language = useLanguage();
  const load = useSettlements();
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const found = payDays(load.data.items).find((d) => d.paidOn === day);
  if (!found) return <StateView status="empty" />;
  return (
    <>
      <h1 style={page.title}>
        {t('dist.money.dayTitle', {
          day: formatDate(`${day}T12:00:00Z`, language),
        })}
      </h1>
      <Breakdown figures={found} />
      {found.items.map((s) => (
        <Link
          key={s.restockOrderId}
          href={`/orders/view/?id=${s.restockOrderId}`}
          style={page.item}
        >
          <div style={page.spread}>
            <p style={page.body}>{s.storeName}</p>
            <p style={page.body}>{formatNaira(s.netKobo)}</p>
          </div>
          <p style={page.muted}>
            {t(
              s.paidBy === 'store'
                ? 'dist.money.paidByShop'
                : 'dist.money.paidByCredit',
            )}
          </p>
        </Link>
      ))}
    </>
  );
}

export function StatementView() {
  const t = useT();
  const language = useLanguage();
  const load = useSettlements();
  const [chosen, setChosen] = useState<string | null>(null);
  if (!load.data)
    return (
      <StateView
        status={load.failed ? 'error' : 'loading'}
        onRetry={load.reload}
      />
    );
  const list = months(load.data.items);
  if (list.length === 0)
    return (
      <>
        <h1 style={page.title}>{t('dist.money.statement')}</h1>
        <StateView status="empty" />
      </>
    );
  const month = chosen ?? list[0];
  const name = (m: string) =>
    new Intl.DateTimeFormat(language, {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${m}-15T12:00:00Z`));
  return (
    <>
      <h1 style={page.title}>
        {t('dist.money.statementTitle', { month: name(month) })}
      </h1>
      <div style={page.row}>
        {list.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setChosen(m)}
            style={{ ...page.chip, ...(m === month ? page.chipOn : {}) }}
          >
            {name(m)}
          </button>
        ))}
      </div>
      <Breakdown figures={monthTotals(load.data.items, month)} />
    </>
  );
}
