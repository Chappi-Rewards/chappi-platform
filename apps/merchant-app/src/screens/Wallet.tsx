import { useEffect, useState } from 'react';
import { MERCHANT_MONTHLY_FEE_CAP_BPS } from '../../../../packages/config/params.js';
import {
  formatBps,
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  feeShareBps,
  type AccountProblem,
  type Bank,
  type MoneyLine,
  type Payout,
  type PayoutAccount,
  type Statement,
  type StoreWallet,
  type Wallet,
} from '../wallet.js';
import { Body, Row, Screen } from '../ui.js';

export const LINE_KEY = {
  order_payments: 'merchant.money.orderPayments',
  redemptions: 'merchant.money.redemptions',
  collections: 'merchant.money.collections',
  bonuses_released: 'merchant.money.bonusesReleased',
  rewards_fee: 'merchant.money.rewardsFee',
  order_commission: 'merchant.money.orderCommission',
  collections_fee: 'merchant.money.collectionsFee',
  points_funded: 'merchant.money.pointsFunded',
  credit_repayment: 'merchant.money.creditRepayment',
  bill_purchases: 'merchant.money.billPurchases',
  cap_rebate: 'merchant.money.capRebate',
} as const satisfies Record<MoneyLine['kind'], string>;

// Money taken from the shop shows in brackets, as on a statement.
export const signed = (kobo: number) =>
  kobo < 0 ? `(${formatNaira(-kobo)})` : formatNaira(kobo);

// "December 2026", in the shop's language, from "2026-12".
export function monthName(month: string, language: string): string {
  const date = new Date(`${month}-15T12:00:00Z`);
  try {
    return new Intl.DateTimeFormat(language, {
      month: 'long',
      year: 'numeric',
      timeZone: 'Africa/Lagos',
    }).format(date);
  } catch {
    return month;
  }
}

function Lines({ lines }: { lines: MoneyLine[] }) {
  const t = useT();
  return (
    <>
      {lines.map((l) => (
        <Row
          key={l.kind}
          title={t(LINE_KEY[l.kind])}
          detail={t('merchant.money.count', { count: l.count })}
          note={signed(l.amountKobo)}
        />
      ))}
    </>
  );
}

const accountName = (a: PayoutAccount) =>
  `${a.bankName} ****${a.accountNumberLast4}`;

export function WalletScreen({
  wallet,
  onPayouts,
  onStatements,
  onAccount,
  onCredit,
  onBills,
}: {
  wallet: Wallet;
  onBills: () => void;
  onPayouts: () => void;
  onStatements: () => void;
  onAccount: () => void;
  onCredit: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [data, setData] = useState<{
    wallet: StoreWallet;
    today: Payout | null;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await wallet.summary();
    setFailed(!found);
    setData(found);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!data) {
    return (
      <Screen title={t('merchant.wallet.title')}>
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      </Screen>
    );
  }
  const w = data.wallet;
  return (
    <Screen title={t('merchant.wallet.title')}>
      <Card title={signed(w.dueKobo)} tone="tint">
        <Body>
          {w.account
            ? t('merchant.wallet.next', {
                date: formatDate(w.nextPayoutOn, language),
                account: accountName(w.account),
              })
            : t('merchant.wallet.noAccount')}
        </Body>
        {!w.account ? (
          <Button
            label={t('merchant.wallet.addAccount')}
            onPress={onAccount}
            fullWidth
          />
        ) : null}
        {w.heldBonusKobo > 0 ? (
          <Body muted>
            {t('merchant.wallet.held', {
              amount: formatNaira(w.heldBonusKobo),
            })}
          </Body>
        ) : null}
      </Card>
      {data.today && data.today.lines.length > 0 ? (
        <Card title={t('merchant.wallet.today')}>
          <Lines lines={data.today.lines} />
          <Row
            title={t('merchant.wallet.toBePaid')}
            note={signed(data.today.netKobo)}
          />
        </Card>
      ) : null}
      <Row
        title={t('merchant.wallet.fees')}
        detail={t('merchant.wallet.feeShare', {
          share: formatBps(feeShareBps(w.monthFeesKobo, w.monthSalesKobo)),
          cap: formatBps(MERCHANT_MONTHLY_FEE_CAP_BPS),
        })}
      />
      <Row title={t('merchant.wallet.payouts')} onPress={onPayouts} />
      <Row title={t('merchant.wallet.statements')} onPress={onStatements} />
      <Row title={t('merchant.wallet.bills')} onPress={onBills} />
      <Row title={t('merchant.wallet.credit')} onPress={onCredit} />
      <Row
        title={t('merchant.wallet.account')}
        detail={w.account ? accountName(w.account) : undefined}
        onPress={onAccount}
      />
    </Screen>
  );
}

export function PayoutsScreen({ wallet }: { wallet: Wallet }) {
  const t = useT();
  const language = useLanguage();
  const [payouts, setPayouts] = useState<Payout[] | null>(null);
  useEffect(() => {
    void wallet.payouts().then(setPayouts);
  }, []);
  const state = (p: Payout) => {
    switch (p.status) {
      case 'building':
        return t('merchant.payouts.building', {
          date: formatDate(p.payOn, language),
        });
      case 'scheduled':
        return t('merchant.payouts.scheduled', {
          date: formatDate(p.payOn, language),
        });
      case 'paid':
        return t('merchant.payouts.paid', {
          time: p.paidAt ? formatDate(p.paidAt, language, 'dateTime') : '',
        });
      case 'failed':
        return t('merchant.payouts.failed');
    }
  };
  return (
    <Screen title={t('merchant.payouts.title')}>
      {!payouts ? (
        <StateView status="loading" />
      ) : payouts.length === 0 ? (
        <StateView status="empty" />
      ) : (
        payouts.map((p) => (
          <Row
            key={p.id}
            title={t('merchant.payouts.for', {
              date: formatDate(p.forDate, language),
            })}
            detail={state(p)}
            note={signed(p.netKobo)}
          />
        ))
      )}
    </Screen>
  );
}

export function StatementsScreen({
  wallet,
  onOpen,
}: {
  wallet: Wallet;
  onOpen: (s: Statement) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [statements, setStatements] = useState<Statement[] | null>(null);
  useEffect(() => {
    void wallet.statements().then(setStatements);
  }, []);
  return (
    <Screen title={t('merchant.statements.title')}>
      {!statements ? (
        <StateView status="loading" />
      ) : statements.length === 0 ? (
        <StateView status="empty" />
      ) : (
        statements.map((s) => (
          <Row
            key={s.id}
            title={monthName(s.month, language)}
            detail={t('merchant.statements.line', {
              sales: formatNaira(s.salesKobo),
              share: formatBps(feeShareBps(s.feesChargedKobo, s.salesKobo)),
            })}
            onPress={() => onOpen(s)}
          />
        ))
      )}
    </Screen>
  );
}

export function StatementScreen({ statement }: { statement: Statement }) {
  const t = useT();
  const language = useLanguage();
  const s = statement;
  return (
    <Screen title={monthName(s.month, language)}>
      <Row
        title={t('merchant.statement.sales')}
        note={formatNaira(s.salesKobo)}
      />
      <Lines lines={s.lines} />
      <Row
        title={t('merchant.statement.feesBefore')}
        note={signed(-s.feesBeforeCapKobo)}
      />
      <Row
        title={t('merchant.statement.cap', {
          cap: formatBps(MERCHANT_MONTHLY_FEE_CAP_BPS),
        })}
        note={formatNaira(s.feeCapKobo)}
      />
      <Row
        title={t('merchant.statement.charged')}
        detail={t('merchant.statement.share', {
          share: formatBps(feeShareBps(s.feesChargedKobo, s.salesKobo)),
        })}
        note={signed(-s.feesChargedKobo)}
      />
      <Row title={t('merchant.statement.net')} note={signed(s.netPaidKobo)} />
    </Screen>
  );
}

const ACCOUNT_PROBLEM = {
  choose_bank: 'merchant.account.chooseBank',
  invalid_number: 'merchant.account.invalidNumber',
  not_confirmed: 'merchant.account.notConfirmed',
} as const satisfies Record<AccountProblem, string>;

export function PayoutAccountScreen({
  wallet,
  onSaved,
}: {
  wallet: Wallet;
  onSaved: (account: PayoutAccount) => void;
}) {
  const t = useT();
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [bank, setBank] = useState<string | null>(null);
  const [number, setNumber] = useState('');
  const [problem, setProblem] = useState<AccountProblem | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void wallet.banks().then(setBanks);
  }, []);
  const save = async () => {
    setBusy(true);
    const result = await wallet.setAccount(bank, number);
    setBusy(false);
    if (typeof result === 'string') setProblem(result);
    else onSaved(result);
  };
  return (
    <Screen
      title={t('merchant.account.title')}
      footer={
        <Button
          label={t('merchant.account.save')}
          onPress={save}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.account.note')}</Body>
      <Body muted>{t('merchant.account.bank')}</Body>
      {!banks ? (
        <StateView status="loading" />
      ) : (
        banks.map((b) => (
          <Row
            key={b.code}
            title={b.name}
            selected={bank === b.code}
            onPress={() => setBank(b.code)}
          />
        ))
      )}
      <Field
        label={t('merchant.account.number')}
        value={number}
        onChange={setNumber}
        keyboard="number-pad"
        error={problem ? t(ACCOUNT_PROBLEM[problem]) : undefined}
      />
    </Screen>
  );
}

export function AccountSaved({
  account,
  onDone,
}: {
  account: PayoutAccount;
  onDone: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('merchant.account.saved')}
      footer={
        <Button label={t('merchant.account.done')} onPress={onDone} fullWidth />
      }
    >
      <Body>
        {t('merchant.account.savedBody', {
          account: accountName(account),
          name: account.accountName,
        })}
      </Body>
    </Screen>
  );
}
