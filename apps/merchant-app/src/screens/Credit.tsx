import { useEffect, useState } from 'react';
import {
  formatBps,
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Supplier } from '../restock.js';
import type {
  CreditApplication,
  CreditProblem,
  CreditProduct,
  StoreCredit,
  Wallet,
} from '../wallet.js';
import { Body, Row, Screen } from '../ui.js';

type Rule = StoreCredit['partnerStore']['rules'][number];
export type CreditType = 'stock' | 'growth';

// Each Partner Store rule in words, with its own measure: months, kobo, a count or basis points.
function ruleText(t: ReturnType<typeof useT>, r: Rule): string {
  switch (r.rule) {
    case 'months_on_chappi':
      return t('merchant.partner.months', {
        current: r.current,
        target: r.target,
      });
    case 'verified_sale_every_week':
      return t('merchant.partner.weekly');
    case 'average_monthly_sales':
      return t('merchant.partner.sales', {
        current: formatNaira(r.current),
        target: formatNaira(r.target),
      });
    case 'average_monthly_redemptions':
      return t('merchant.partner.redemptions', {
        current: formatCount(r.current),
        target: formatCount(r.target),
      });
    case 'fraud_flag_rate':
      return t('merchant.partner.fraud', {
        current: formatBps(r.current),
        target: formatBps(r.target),
      });
    case 'order_acceptance_rate':
      return t('merchant.partner.acceptance', {
        current: formatBps(r.current),
        target: formatBps(r.target),
      });
    case 'stock_checks_on_time':
      return t('merchant.partner.stockChecks');
    case 'no_missed_repayment':
      return t('merchant.partner.repayments');
  }
}

const PRODUCT_KEY = {
  non_interest: 'merchant.credit.nonInterest',
  conventional: 'merchant.credit.conventional',
} as const;

export function CreditScreen({
  wallet,
  onApply,
}: {
  wallet: Wallet;
  onApply: (type: CreditType) => void;
}) {
  const t = useT();
  const [credit, setCredit] = useState<StoreCredit | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await wallet.credit();
    setFailed(!found);
    setCredit(found);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!credit) {
    return (
      <Screen title={t('merchant.credit.title')}>
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      </Screen>
    );
  }
  const stock = credit.stockCredit;
  const growth = credit.growthCredit;
  const partner = credit.partnerStore;
  return (
    <Screen title={t('merchant.credit.title')}>
      <Card title={t('merchant.credit.stock')}>
        {stock.status === 'approved' && stock.limitKobo !== null ? (
          <>
            <Body>
              {t('merchant.credit.available', {
                amount: formatNaira(
                  Math.max(0, stock.limitKobo - stock.usedKobo),
                ),
              })}
            </Body>
            <Body muted>
              {t('merchant.credit.used', {
                used: formatNaira(stock.usedKobo),
                limit: formatNaira(stock.limitKobo),
                cap: formatBps(credit.repaymentCapBps),
              })}
            </Body>
            {stock.product ? (
              <Body muted>{t(PRODUCT_KEY[stock.product])}</Body>
            ) : null}
          </>
        ) : stock.status === 'not_eligible' ? (
          <Body>{t('merchant.credit.notEligible')}</Body>
        ) : (
          <>
            <Body>
              {t(
                stock.status === 'declined'
                  ? 'merchant.credit.declined'
                  : 'merchant.credit.stockPitch',
              )}
            </Body>
            <Button
              label={t('merchant.credit.apply')}
              onPress={() => onApply('stock')}
              fullWidth
            />
          </>
        )}
        {credit.owedKobo > 0 ? (
          <Body>
            {t('merchant.credit.owed', {
              amount: formatNaira(credit.owedKobo),
            })}
          </Body>
        ) : null}
      </Card>
      <Card title={t('merchant.partner.title')}>
        <Body>
          {t(
            partner.status === 'partner_store'
              ? 'merchant.partner.yes'
              : partner.status === 'awaiting_approval'
                ? 'merchant.partner.awaiting'
                : 'merchant.partner.notYet',
          )}
        </Body>
        {partner.rules.map((r) => (
          <Row
            key={r.rule}
            title={ruleText(t, r)}
            note={t(r.met ? 'merchant.partner.met' : 'merchant.partner.notMet')}
          />
        ))}
        {partner.status === 'partner_store' ? (
          growth.status === 'approved' && growth.limitKobo !== null ? (
            <Body>
              {t('merchant.credit.growthApproved', {
                amount: formatNaira(growth.limitKobo),
              })}
            </Body>
          ) : (
            <Button
              label={t('merchant.credit.applyGrowth')}
              onPress={() => onApply('growth')}
              fullWidth
            />
          )
        ) : null}
      </Card>
      <Body muted>{t('merchant.credit.note')}</Body>
    </Screen>
  );
}

const PROBLEM = {
  consent_required: 'merchant.credit.consentNeeded',
  invalid_amount: 'merchant.credit.invalidAmount',
  choose_supplier: 'merchant.credit.chooseSupplier',
  not_available: 'merchant.credit.notAvailable',
  error: 'state.error',
} as const satisfies Record<CreditProblem, string>;

export function ApplyCredit({
  wallet,
  type,
  suppliers,
  onDecided,
}: {
  wallet: Wallet;
  type: CreditType;
  suppliers: () => Promise<Supplier[] | null>;
  onDecided: (application: CreditApplication) => void;
}) {
  const t = useT();
  const [product, setProduct] = useState<CreditProduct>('non_interest');
  const [consent, setConsent] = useState(false);
  const [amount, setAmount] = useState('');
  const [supplier, setSupplier] = useState<string | null>(null);
  const [list, setList] = useState<Supplier[] | null>(null);
  const [problem, setProblem] = useState<CreditProblem | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (type === 'growth') void suppliers().then(setList);
  }, [type]);
  const apply = async () => {
    setBusy(true);
    const result =
      type === 'stock'
        ? await wallet.applyForStockCredit(product, consent)
        : await wallet.applyForGrowthCredit(product, consent, amount, supplier);
    setBusy(false);
    if (typeof result === 'string') setProblem(result);
    else onDecided(result);
  };
  return (
    <Screen
      title={t(
        type === 'stock' ? 'merchant.credit.stock' : 'merchant.credit.growth',
      )}
      footer={
        <>
          {problem ? <Body>{t(PROBLEM[problem])}</Body> : null}
          <Button
            label={t('merchant.credit.apply')}
            onPress={apply}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        </>
      }
    >
      <Body>{t('merchant.credit.chooseType')}</Body>
      <Row
        title={t('merchant.credit.nonInterest')}
        detail={t('merchant.credit.nonInterestBody')}
        selected={product === 'non_interest'}
        onPress={() => setProduct('non_interest')}
      />
      <Row
        title={t('merchant.credit.conventional')}
        detail={t('merchant.credit.conventionalBody')}
        selected={product === 'conventional'}
        onPress={() => setProduct('conventional')}
      />
      {type === 'growth' ? (
        <>
          <Field
            label={t('merchant.credit.amount')}
            value={amount}
            onChange={setAmount}
            keyboard="decimal-pad"
          />
          <Body muted>{t('merchant.credit.paidTo')}</Body>
          {!list ? (
            <StateView status="loading" />
          ) : (
            list.map((s) => (
              <Row
                key={s.id}
                title={s.name}
                selected={supplier === s.id}
                onPress={() => setSupplier(s.id)}
              />
            ))
          )}
        </>
      ) : null}
      <Row
        title={t('merchant.credit.consent')}
        selected={consent}
        onPress={() => setConsent(!consent)}
      />
    </Screen>
  );
}

export function CreditDecision({
  application,
  onDone,
}: {
  application: CreditApplication;
  onDone: () => void;
}) {
  const t = useT();
  const a = application;
  const body =
    a.status === 'approved'
      ? t(
          a.type === 'stock'
            ? 'merchant.credit.stockYes'
            : 'merchant.credit.growthYes',
          {
            amount: formatNaira(a.limitKobo ?? 0),
            months: a.termMonths ?? 0,
          },
        )
      : a.declineReason === 'above_limit' && a.limitKobo !== null
        ? t('merchant.credit.aboveLimit', { amount: formatNaira(a.limitKobo) })
        : t('merchant.credit.no');
  return (
    <Screen
      title={t(
        a.status === 'approved'
          ? 'merchant.credit.approvedTitle'
          : 'merchant.credit.declinedTitle',
      )}
      footer={
        <Button label={t('merchant.credit.back')} onPress={onDone} fullWidth />
      }
    >
      <Body>{body}</Body>
    </Screen>
  );
}
