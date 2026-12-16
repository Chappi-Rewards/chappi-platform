import { useEffect, useState } from 'react';
import {
  Button,
  Field,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatNaira } from '../../../../packages/i18n/src/index.mjs';
import { POINT_VALUE_KOBO } from '../../../../packages/config/params.js';
import type { BillKind, Biller, BillPurchase } from '../api.js';
import { customerIdFor } from '../bills.js';
import { displayPhone } from '../phone.js';
import { Body, Choices, Done, Notice, Panel, Screen } from '../ui.js';

const KINDS: BillKind[] = ['airtime', 'data', 'electricity', 'tv'];

export interface BillRequest {
  billerId: string;
  customerId: string;
  amountKobo: number;
  pin: string;
}

export function Bills({
  kind,
  setKind,
  billers,
  points,
  pinSet,
  ownPhone,
  busy,
  problem,
  onBuy,
  onSetPin,
  onBack,
}: {
  kind: BillKind;
  setKind: (kind: BillKind) => void;
  billers: Biller[];
  points: number;
  pinSet: boolean;
  ownPhone: string;
  busy: boolean;
  problem: string | null;
  onBuy: (request: BillRequest) => void;
  onSetPin: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [billerId, setBillerId] = useState<string | null>(null);
  const [customer, setCustomer] = useState('');
  const [naira, setNaira] = useState('');
  const [pin, setPin] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  useEffect(() => {
    setBillerId(billers[0]?.id ?? null);
    setCustomer(
      kind === 'airtime' || kind === 'data' ? displayPhone(ownPhone) : '',
    );
  }, [billers, kind, ownPhone]);
  const biller = billers.find((b) => b.id === billerId) ?? null;
  const amountKobo = Math.round(Number(naira.replace(/[^\d]/g, '')) * 100);
  const pointsNeeded = Math.ceil(amountKobo / POINT_VALUE_KOBO);
  const buy = () => {
    if (!biller) return;
    const customerId = customerIdFor(biller.customerIdFormat, customer);
    if (!customerId)
      return setInvalid(t(`shopper.bills.bad.${biller.customerIdFormat}`));
    if (amountKobo < biller.minKobo || amountKobo > biller.maxKobo)
      return setInvalid(
        t('shopper.bills.range', {
          min: formatNaira(biller.minKobo),
          max: formatNaira(biller.maxKobo),
        }),
      );
    if (pointsNeeded > points) return setInvalid(t('shopper.bills.short'));
    if (!/^\d{4}$/.test(pin)) return setInvalid(t('shopper.pin.four'));
    setInvalid(null);
    onBuy({ billerId: biller.id, customerId, amountKobo, pin });
  };
  return (
    <Screen
      title={t('shopper.bills.title')}
      onBack={onBack}
      footer={
        pinSet ? (
          <Button
            label={t(`shopper.bills.buy.${kind}`, {
              amount: formatNaira(amountKobo),
            })}
            onPress={buy}
            status={busy ? 'loading' : biller && amountKobo ? 'ready' : 'empty'}
            fullWidth
          />
        ) : (
          <Button
            label={t('shopper.pin.setFirst')}
            onPress={onSetPin}
            fullWidth
          />
        )
      }
    >
      <Choices
        label={t('shopper.bills.kind')}
        options={KINDS.map((k) => ({
          value: k,
          label: t(`shopper.bills.kind.${k}`),
        }))}
        value={kind}
        onChange={setKind}
      />
      {billers.length ? (
        <Choices
          label={t('shopper.bills.provider')}
          options={billers.map((b) => ({ value: b.id, label: b.name }))}
          value={billerId}
          onChange={setBillerId}
        />
      ) : (
        <Body muted>{t('state.loading')}</Body>
      )}
      {biller ? (
        <Field
          label={t(`shopper.bills.customer.${biller.customerIdFormat}`)}
          value={customer}
          onChange={setCustomer}
          keyboard="phone-pad"
        />
      ) : null}
      <Field
        label={t('shopper.bills.amount')}
        value={naira}
        onChange={setNaira}
        keyboard="number-pad"
        hint={
          biller
            ? t('shopper.bills.range', {
                min: formatNaira(biller.minKobo),
                max: formatNaira(biller.maxKobo),
              })
            : undefined
        }
      />
      <Panel tint>
        <Body strong small>
          {t('shopper.bills.withPoints')}
        </Body>
        <Body small muted>
          {t('shopper.bills.uses', { count: pointsNeeded, available: points })}
        </Body>
      </Panel>
      {pinSet ? (
        <Field
          label={t('shopper.pin.enter')}
          value={pin}
          onChange={setPin}
          keyboard="number-pad"
          secure
        />
      ) : (
        <Body small muted>
          {t('shopper.pin.needed')}
        </Body>
      )}
      {invalid || problem ? <Notice>{invalid ?? problem}</Notice> : null}
    </Screen>
  );
}

export function BillDone({
  purchase,
  onHome,
}: {
  purchase: BillPurchase;
  onHome: () => void;
}) {
  const t = useT();
  const refunded = purchase.status === 'refunded';
  return (
    <Screen
      footer={
        <Button label={t('shopper.backHome')} onPress={onHome} fullWidth />
      }
    >
      <Done
        title={
          refunded
            ? t('shopper.bills.refundedTitle')
            : t(`shopper.bills.done.${purchase.kind}`)
        }
        body={
          refunded
            ? t('shopper.bills.refundedBody', { biller: purchase.billerName })
            : t('shopper.bills.doneBody', {
                amount: formatNaira(purchase.amountKobo),
                customer: purchase.customerId,
                count: purchase.pointsUsed,
              })
        }
      />
      {purchase.token ? (
        <Panel tint>
          <Body small muted>
            {t('shopper.bills.token')}
          </Body>
          <Body strong>{purchase.token}</Body>
        </Panel>
      ) : null}
    </Screen>
  );
}
