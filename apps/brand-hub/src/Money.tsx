'use client';
import type { MessageKey } from '../../../packages/i18n/src/index.mjs';
import { useEffect, useState } from 'react';
import { formatNaira } from '../../../packages/i18n/src/format.mjs';
import { Button, Field, StateView, useT } from '../../../packages/ui/src/index.js';
import type { Claim, Wallet } from './campaigns.js';
import { useHub } from './hub.js';
import { Stat } from './Campaigns.js';
import { hub } from './styles.js';

// The campaign wallet: what is free, what running campaigns hold, and the account to pay into.
export function WalletView() {
  const t = useT();
  const { desk } = useHub();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await desk.wallet();
    setFailed(!found);
    setWallet(found);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!wallet) return <StateView status={failed ? 'error' : 'loading'} onRetry={load} />;
  const spaced = `${wallet.accountNumber.slice(0, 4)} ${wallet.accountNumber.slice(4, 8)} ${wallet.accountNumber.slice(8)}`;
  return (
    <>
      <div style={hub.row}>
        <h1 style={hub.h1}>{t('brand.wallet.title')}</h1>
        <Button label={t('brand.wallet.refresh')} kind="secondary" onPress={load} />
      </div>
      <div style={hub.stats}>
        <Stat label={t('brand.wallet.balance')} value={formatNaira(wallet.balanceKobo)} note={t('brand.wallet.heldAt', { bank: wallet.bankName })} />
        <Stat label={t('brand.wallet.committed')} value={formatNaira(wallet.committedKobo)} note={t('brand.wallet.committedNote')} />
      </div>
      <section style={{ ...hub.card, maxWidth: 560 }}>
        <h2 style={hub.h2}>{t('brand.wallet.addFunds')}</h2>
        <p style={hub.body}>{t('brand.wallet.transfer')}</p>
        <p style={hub.label}>{t('brand.wallet.bank')}</p>
        <p style={hub.body}>{wallet.bankName}</p>
        <p style={hub.label}>{t('brand.wallet.accountNumber')}</p>
        <p style={hub.code}>{spaced}</p>
        <p style={hub.label}>{t('brand.wallet.accountName')}</p>
        <p style={hub.body}>{wallet.accountName}</p>
        <Button label={t('brand.wallet.copy')} kind="secondary" onPress={() => void navigator.clipboard?.writeText(wallet.accountNumber)} />
      </section>
    </>
  );
}

const CLAIM_STATUS = { requested: 'calm', approved: 'live', rejected: 'warn', expired: 'done' } as const;
const CLAIM_ERRORS: Record<string, string> = {
  already_requested: 'brand.claims.already',
  already_claimed: 'brand.claims.other',
};

// Catalogue claims: products whose official name and photo the brand controls.
export function ClaimsView() {
  const t = useT();
  const { desk } = useHub();
  const [brandId, setBrandId] = useState<string | null>(null);
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ id: string; name: string; size: string; gtin: string | null }[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const load = async () => {
    setFailed(false);
    const wallet = await desk.wallet();
    if (!wallet) return setFailed(true);
    setBrandId(wallet.brandId);
    const list = await desk.claims(wallet.brandId);
    setFailed(!list);
    setClaims(list);
  };
  useEffect(() => {
    void load();
  }, []);
  const find = async () => setFound(search.trim().length >= 2 ? await desk.findProducts(search) : []);
  const claim = async (productId: string) => {
    if (!brandId) return;
    const done = await desk.claim(brandId, productId);
    setProblem(done.ok ? null : t((CLAIM_ERRORS[done.error] ?? 'state.error') as MessageKey));
    if (done.ok) {
      setFound(null);
      setSearch('');
      await load();
    }
  };
  return (
    <>
      <h1 style={hub.h1}>{t('brand.menu.claims')}</h1>
      <p style={hub.muted}>{t('brand.claims.intro')}</p>
      <section style={hub.card}>
        {!claims ? (
          <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
        ) : !claims.length ? (
          <StateView status="empty" message={t('brand.claims.none')} />
        ) : (
          <table style={hub.table}>
            <thead>
              <tr>
                <th style={hub.th}>{t('brand.claims.product')}</th>
                <th style={hub.th}>{t('brand.claims.barcode')}</th>
                <th style={hub.th}>{t('brand.claims.until')}</th>
                <th style={hub.th}>{t('brand.claims.status')}</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id}>
                  <td style={hub.td}>{`${c.product.name} ${c.product.size}`}</td>
                  <td style={hub.td}>{c.product.gtin ?? ''}</td>
                  <td style={hub.td}>{c.validUntil ?? ''}</td>
                  <td style={hub.td}>
                    <span style={hub.pill(CLAIM_STATUS[c.status])}>{t(`brand.claims.${c.status}` as MessageKey)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section style={{ ...hub.card, maxWidth: 560 }}>
        <h2 style={hub.h2}>{t('brand.claims.new')}</h2>
        <Field label={t('brand.claims.search')} value={search} onChange={setSearch} inputMode="search" />
        <Button label={t('brand.claims.find')} kind="secondary" onPress={find} />
        {found && !found.length ? <p style={hub.muted}>{t('brand.claims.notFound')}</p> : null}
        {found?.map((p) => (
          <div key={p.id} style={hub.row}>
            <p style={hub.body}>{`${p.name} ${p.size}${p.gtin ? `, ${p.gtin}` : ''}`}</p>
            <Button label={t('brand.claims.claim')} onPress={() => claim(p.id)} />
          </div>
        ))}
        {problem ? <p style={hub.error}>{problem}</p> : null}
        <p style={hub.muted}>{t('brand.claims.fee')}</p>
      </section>
    </>
  );
}
