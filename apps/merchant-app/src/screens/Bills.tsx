import { useEffect, useState } from 'react';
import { formatNaira } from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type {
  BillKind,
  BillProblem,
  BillPurchase,
  Biller,
  Bills,
} from '../bills.js';
import { toLocal } from '../phone.js';
import { Body, Row, Screen, Segments } from '../ui.js';

const KINDS: {
  value: BillKind;
  key:
    | 'merchant.bills.airtime'
    | 'merchant.bills.data'
    | 'merchant.bills.electricity'
    | 'merchant.bills.tv';
}[] = [
  { value: 'airtime', key: 'merchant.bills.airtime' },
  { value: 'data', key: 'merchant.bills.data' },
  { value: 'electricity', key: 'merchant.bills.electricity' },
  { value: 'tv', key: 'merchant.bills.tv' },
];
const CUSTOMER = {
  phone: 'merchant.bills.phone',
  meter: 'merchant.bills.meter',
  smartcard: 'merchant.bills.smartcard',
} as const satisfies Record<Biller['customerIdFormat'], string>;
const PROBLEM = {
  choose_biller: 'merchant.bills.chooseBiller',
  invalid_customer: 'merchant.bills.invalidCustomer',
  invalid_amount: 'merchant.bills.invalidAmount',
  error: 'state.error',
} as const satisfies Record<BillProblem, string>;

export function BillsScreen({
  bills,
  onDone,
}: {
  bills: Bills;
  onDone: (purchase: BillPurchase) => void;
}) {
  const t = useT();
  const [kind, setKind] = useState<BillKind>('airtime');
  const [billers, setBillers] = useState<Biller[] | null>(null);
  const [biller, setBiller] = useState<Biller | null>(null);
  const [due, setDue] = useState<number | null>(null);
  const [customer, setCustomer] = useState('');
  const [amount, setAmount] = useState('');
  const [problem, setProblem] = useState<BillProblem | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void bills.dueKobo().then(setDue);
  }, []);
  useEffect(() => {
    setBillers(null);
    setBiller(null);
    void bills.billers(kind).then(setBillers);
  }, [kind]);
  const pay = async () => {
    setBusy(true);
    const result = await bills.buy(biller, customer, amount);
    setBusy(false);
    if (typeof result === 'string') setProblem(result);
    else onDone(result);
  };
  return (
    <Screen
      title={t('merchant.bills.title')}
      footer={
        <>
          {problem ? <Body>{t(PROBLEM[problem])}</Body> : null}
          <Button
            label={t('merchant.bills.pay')}
            onPress={pay}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        </>
      }
    >
      <Segments
        options={KINDS.map((k) => ({ value: k.value, label: t(k.key) }))}
        value={kind}
        onChange={setKind}
      />
      {!billers ? (
        <StateView status="loading" />
      ) : (
        billers.map((b) => (
          <Row
            key={b.id}
            title={b.name}
            detail={t('merchant.bills.limits', {
              min: formatNaira(b.minKobo),
              max: formatNaira(b.maxKobo),
            })}
            selected={biller?.id === b.id}
            onPress={() => setBiller(b)}
          />
        ))
      )}
      <Field
        label={t(CUSTOMER[biller?.customerIdFormat ?? 'phone'])}
        value={customer}
        onChange={setCustomer}
        keyboard={
          biller?.customerIdFormat === 'phone' || !biller
            ? 'phone-pad'
            : 'number-pad'
        }
      />
      <Field
        label={t('merchant.bills.amount')}
        value={amount}
        onChange={setAmount}
        keyboard="number-pad"
      />
      {due !== null ? (
        <Body muted>
          {t('merchant.bills.from', { amount: formatNaira(due) })}
        </Body>
      ) : null}
    </Screen>
  );
}

export function BillDone({
  purchase,
  onBack,
}: {
  purchase: BillPurchase;
  onBack: () => void;
}) {
  const t = useT();
  const p = purchase;
  const who = p.customerId.startsWith('+')
    ? toLocal(p.customerId)
    : p.customerId;
  return (
    <Screen
      title={t(
        p.status === 'successful'
          ? 'merchant.bills.done'
          : 'merchant.bills.refunded',
      )}
      footer={
        <Button label={t('merchant.bills.back')} onPress={onBack} fullWidth />
      }
    >
      {p.status === 'successful' ? (
        <>
          <Body>
            {t('merchant.bills.doneBody', {
              biller: p.billerName,
              amount: formatNaira(p.amountKobo),
              customer: who,
            })}
          </Body>
          {p.token ? (
            <Body>{t('merchant.bills.token', { token: p.token })}</Body>
          ) : null}
          <Body muted>
            {t('merchant.bills.reference', { reference: p.reference })}
          </Body>
        </>
      ) : (
        <Body>
          {t('merchant.bills.refundedBody', { biller: p.billerName })}
        </Body>
      )}
    </Screen>
  );
}
