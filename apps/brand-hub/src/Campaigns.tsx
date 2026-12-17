'use client';
import type { MessageKey } from '../../../packages/i18n/src/index.mjs';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatNaira } from '../../../packages/i18n/src/format.mjs';
import { Button, StateView, useT } from '../../../packages/ui/src/index.js';
import { dayOf, lagosToday, resultsCsv, statusKey, type Campaign, type Results, type Wallet } from './campaigns.js';
import { useHub } from './hub.js';
import { hub } from './styles.js';

const TONE = { draft: 'calm', scheduled: 'calm', live: 'live', paused: 'warn', ended: 'done', exhausted: 'done' } as const;

export function StatusPill({ campaign }: { campaign: Campaign }) {
  const t = useT();
  const label = campaign.status === 'live' ? t('brand.status.liveDay', { day: dayOf(campaign, lagosToday()) }) : t(statusKey(campaign.status) as MessageKey);
  return <span style={hub.pill(TONE[campaign.status])}>{label}</span>;
}

// Campaigns with their results, loaded together for the overview and the list.
export function useCampaigns() {
  const { desk } = useHub();
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [results, setResults] = useState<Record<string, Results>>({});
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await desk.campaigns();
    if (!found) return setFailed(true);
    setCampaigns(found);
    const pairs = await Promise.all(found.filter((c) => c.status !== 'draft').map(async (c) => [c.id, await desk.results(c.id)] as const));
    setResults(Object.fromEntries(pairs.filter((p): p is readonly [string, Results] => p[1] !== null)));
  };
  useEffect(() => {
    void load();
  }, []);
  return { campaigns, results, failed, load };
}

export function CampaignTable({ campaigns, results }: { campaigns: Campaign[]; results: Record<string, Results> }) {
  const t = useT();
  if (!campaigns.length) return <StateView status="empty" message={t('brand.campaigns.none')} />;
  return (
    <table style={hub.table}>
      <thead>
        <tr>
          <th style={hub.th}>{t('brand.campaigns.campaign')}</th>
          <th style={hub.th}>{t('brand.campaigns.dates')}</th>
          <th style={hub.th}>{t('brand.campaigns.status')}</th>
          <th style={{ ...hub.th, ...hub.right }}>{t('brand.campaigns.buyerDays')}</th>
          <th style={{ ...hub.th, ...hub.right }}>{t('brand.campaigns.spentOfBudget')}</th>
        </tr>
      </thead>
      <tbody>
        {campaigns.map((c) => (
          <tr key={c.id}>
            <td style={hub.td}>
              <Link href={`/campaign/?id=${c.id}`} style={hub.link}>
                {c.name}
              </Link>
            </td>
            <td style={hub.td}>{t('brand.campaigns.range', { from: c.startsOn, to: c.endsOn })}</td>
            <td style={hub.td}>
              <StatusPill campaign={c} />
            </td>
            <td style={{ ...hub.td, ...hub.right }}>{results[c.id]?.total.buyerDays ?? t('brand.withheld')}</td>
            <td style={{ ...hub.td, ...hub.right }}>
              {t('brand.campaigns.ofBudget', { spent: formatNaira(c.spentKobo), budget: formatNaira(c.budgetKobo) })}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Overview() {
  const t = useT();
  const { desk, session } = useHub();
  const { campaigns, results, failed, load } = useCampaigns();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  useEffect(() => {
    void desk.wallet().then(setWallet);
  }, []);
  if (!campaigns) return <StateView status={failed ? 'error' : 'loading'} onRetry={load} />;
  const all = Object.values(results);
  const sum = (pick: (r: Results) => number | null) => all.reduce((total, r) => total + (pick(r) ?? 0), 0);
  const running = campaigns.filter((c) => c.status === 'live' || c.status === 'paused' || c.status === 'scheduled').length;
  return (
    <>
      <div style={hub.row}>
        <h1 style={hub.h1}>{session.me?.name ? t('brand.overview.hello', { name: session.me.name.split(' ')[0] }) : t('brand.menu.overview')}</h1>
        <Link href="/campaigns/new/" style={hub.link}>
          {t('brand.campaigns.new')}
        </Link>
      </div>
      <div style={hub.stats}>
        <Stat label={t('brand.overview.buyers')} value={String(sum((r) => r.total.shoppers))} note={t('brand.overview.across', { count: running })} />
        <Stat label={t('brand.overview.units')} value={String(sum((r) => r.total.verifiedUnits))} />
        <Stat label={t('brand.overview.shops')} value={String(sum((r) => r.storesJoined))} note={t('brand.overview.shopsNote')} />
        <Stat label={t('brand.overview.wallet')} value={wallet ? formatNaira(wallet.balanceKobo) : ''} note={wallet?.bankName} />
      </div>
      <section style={hub.card}>
        <div style={hub.row}>
          <h2 style={hub.h2}>{t('brand.menu.campaigns')}</h2>
          <Link href="/campaigns/" style={hub.link}>
            {t('brand.seeAll')}
          </Link>
        </div>
        <CampaignTable campaigns={campaigns.slice(0, 5)} results={results} />
      </section>
      <p style={hub.muted}>{t('brand.privacy')}</p>
    </>
  );
}

export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div style={hub.card}>
      <p style={hub.label}>{label}</p>
      <p style={hub.big}>{value}</p>
      {note ? <p style={hub.muted}>{note}</p> : null}
    </div>
  );
}

export function CampaignList() {
  const t = useT();
  const { campaigns, results, failed, load } = useCampaigns();
  return (
    <>
      <div style={hub.row}>
        <h1 style={hub.h1}>{t('brand.menu.campaigns')}</h1>
        <Link href="/campaigns/new/" style={hub.link}>
          {t('brand.campaigns.new')}
        </Link>
      </div>
      <section style={hub.card}>
        {campaigns ? <CampaignTable campaigns={campaigns} results={results} /> : <StateView status={failed ? 'error' : 'loading'} onRetry={load} />}
      </section>
    </>
  );
}

const ACTION_ERRORS: Record<string, string> = {
  wallet_too_low: 'brand.campaign.walletTooLow',
  certificate_required: 'brand.campaign.certificateRequired',
  invalid_dates: 'brand.campaign.datesPassed',
};

// One campaign: live figures while it runs, the closing report once it ends.
export function CampaignView({ id }: { id: string }) {
  const t = useT();
  const { desk } = useHub();
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [failed, setFailed] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await desk.campaign(id);
    if (!found) return setFailed(true);
    setCampaign(found);
    setResults(found.status === 'draft' ? null : await desk.results(id));
  };
  useEffect(() => {
    void load();
  }, [id]);
  if (!campaign) return <StateView status={failed ? 'error' : 'loading'} onRetry={load} />;
  const act = async (action: 'launch' | 'pause' | 'resume' | 'end') => {
    setBusy(true);
    setProblem(null);
    const done = await desk.act(campaign.id, action);
    setBusy(false);
    if (!done.ok) return setProblem(t((ACTION_ERRORS[done.error] ?? 'state.error') as MessageKey));
    await load();
  };
  const download = () => {
    if (!results) return;
    const blob = new Blob([resultsCsv(campaign, results)], { type: 'text/csv' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${campaign.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.csv`;
    link.click();
  };
  const closed = campaign.status === 'ended' || campaign.status === 'exhausted';
  const total = results?.byArea.reduce((sum, a) => sum + (a.shoppers ?? 0), 0) ?? 0;
  return (
    <>
      <div style={hub.row}>
        <div style={hub.wrap}>
          <h1 style={hub.h1}>{closed ? t('brand.campaign.closing', { name: campaign.name }) : campaign.name}</h1>
          <StatusPill campaign={campaign} />
        </div>
        <div style={hub.wrap}>
          {campaign.status === 'draft' ? <Button label={t('brand.campaign.launch')} onPress={() => act('launch')} status={busy ? 'loading' : 'ready'} /> : null}
          {campaign.status === 'live' ? <Button label={t('brand.campaign.pause')} kind="secondary" onPress={() => act('pause')} status={busy ? 'loading' : 'ready'} /> : null}
          {campaign.status === 'paused' ? <Button label={t('brand.campaign.resume')} onPress={() => act('resume')} status={busy ? 'loading' : 'ready'} /> : null}
          {!closed ? <Button label={t('brand.campaign.end')} kind="secondary" onPress={() => act('end')} status={busy ? 'loading' : 'ready'} /> : null}
          {results ? <Button label={t('brand.campaign.csv')} kind="secondary" onPress={download} /> : null}
        </div>
      </div>
      {problem ? <p style={hub.error}>{problem}</p> : null}
      {campaign.status === 'draft' ? (
        <section style={hub.card}>
          <h2 style={hub.h2}>{t('brand.campaign.readyTitle')}</h2>
          <p style={hub.body}>{t('brand.campaign.readyBody', { total: formatNaira(campaign.budgetKobo + campaign.setupFeeKobo) })}</p>
          <Link href="/wallet/" style={hub.link}>
            {t('brand.wallet.addFunds')}
          </Link>
        </section>
      ) : null}
      <div style={hub.stats}>
        <Stat label={t('brand.campaign.buyerDays')} value={results?.total.buyerDays?.toString() ?? t('brand.withheld')} note={t('brand.campaign.expected', { count: campaign.forecast.expectedBuyerDays })} />
        <Stat label={t('brand.campaign.units')} value={results?.total.verifiedUnits?.toString() ?? t('brand.withheld')} />
        <Stat label={t('brand.campaign.shops')} value={String(results?.storesJoined ?? 0)} note={t('brand.campaign.ofMatched', { count: campaign.forecast.matchedStores })} />
        <Stat label={t('brand.campaign.spent')} value={formatNaira(campaign.spentKobo)} note={t('brand.campaign.ofBudget', { budget: formatNaira(campaign.budgetKobo) })} />
      </div>
      {results ? (
        <div style={hub.stats}>
          <section style={hub.card}>
            <h2 style={hub.h2}>{t('brand.campaign.byArea')}</h2>
            {results.byArea.length === 0 ? <p style={hub.muted}>{t('brand.campaign.noneYet')}</p> : null}
            {results.byArea.map((a) => (
              <div key={`${a.city}-${a.area}`} style={hub.row}>
                <p style={{ ...hub.body, width: 160 }}>{a.area}</p>
                <div style={hub.track}>
                  <div style={hub.bar(total ? ((a.shoppers ?? 0) * 100) / total : 0)} />
                </div>
                <p style={{ ...hub.body, width: 80, textAlign: 'right' }}>{a.suppressed ? t('brand.withheld') : a.shoppers}</p>
              </div>
            ))}
            <p style={hub.muted}>{t('brand.campaign.minimum', { count: results.minimumShoppers })}</p>
          </section>
          <section style={hub.card}>
            <h2 style={hub.h2}>{t('brand.campaign.money')}</h2>
            <MoneyRow label={t('brand.campaign.rewards')} kobo={results.shopperRewardsKobo} />
            <MoneyRow label={t('brand.campaign.bonuses')} kobo={results.merchantBonusesKobo} />
            <MoneyRow label={t('brand.campaign.fees')} kobo={results.buyerFeesKobo} />
            <MoneyRow label={closed ? t('brand.campaign.returned') : t('brand.campaign.left')} kobo={closed ? (campaign.refundedKobo ?? 0) : results.remainingKobo} />
            <p style={hub.muted}>
              {results.costPerBuyerDayKobo === null
                ? t('brand.campaign.costWithheld')
                : t('brand.campaign.costPerBuyerDay', { cost: formatNaira(results.costPerBuyerDayKobo) })}
            </p>
            {results.newShoppers !== null ? <p style={hub.muted}>{t('brand.campaign.repeat', { repeat: results.repeatShoppers ?? 0, fresh: results.newShoppers })}</p> : null}
          </section>
        </div>
      ) : null}
      <p style={hub.muted}>{t('brand.privacy')}</p>
    </>
  );
}

function MoneyRow({ label, kobo }: { label: string; kobo: number }) {
  return (
    <div style={hub.row}>
      <p style={hub.body}>{label}</p>
      <p style={{ ...hub.body, fontWeight: 900 }}>{formatNaira(kobo)}</p>
    </div>
  );
}
