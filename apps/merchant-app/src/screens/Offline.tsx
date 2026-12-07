import { useEffect, useState } from 'react';
import {
  OFFLINE_SALE_VERIFICATION_MAX_HOURS,
  OFFLINE_UNSYNCED_SALES_MAX_DAYS,
} from '../../../../packages/config/params.js';
import {
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import type { QueuedItem } from '../../../../packages/mobile-core/src/offline.js';
import {
  Button,
  Field,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { toLocal } from '../phone.js';
import type { AwaitingCode, OfflineSale, SalesSync } from '../sync.js';
import type { Till } from '../till.js';
import { Body, Row, Screen } from '../ui.js';
import { METHOD_KEY } from './Till.js';

// The sale could not reach Chappi: keep it on the phone, with the customer's number for points.
export function SaveOffline({
  till,
  sync,
  onSaved,
}: {
  till: Till;
  sync: SalesSync;
  onSaved: () => void;
}) {
  const t = useT();
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    void sync.overLimit().then(setFull);
  }, []);
  const save = async () => {
    const result = await till.saveOffline(sync, phone);
    if (result) setProblem(true);
    else onSaved();
  };
  return (
    <Screen
      title={t('merchant.offline.title')}
      footer={
        <Button
          label={t('merchant.offline.save', {
            amount: formatNaira(till.totalKobo),
          })}
          onPress={save}
          status={full ? 'empty' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>
        {full
          ? t('merchant.offline.full', {
              days: OFFLINE_UNSYNCED_SALES_MAX_DAYS,
            })
          : t('merchant.offline.body')}
      </Body>
      <Field
        label={t('merchant.offline.phone')}
        value={phone}
        onChange={setPhone}
        keyboard="phone-pad"
        optional
        error={problem ? t('merchant.signIn.invalidPhone') : undefined}
      />
      <Body muted>
        {t('merchant.offline.points', {
          hours: OFFLINE_SALE_VERIFICATION_MAX_HOURS,
        })}
      </Body>
    </Screen>
  );
}

export function OfflineSales({
  sync,
  onSent,
}: {
  sync: SalesSync;
  onSent: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [items, setItems] = useState<QueuedItem<OfflineSale>[] | null>(null);
  const [refused, setRefused] = useState<OfflineSale[]>([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setItems(await sync.pending());
    setRefused(await sync.refused());
  };
  useEffect(() => {
    void load();
  }, []);
  const send = async () => {
    setBusy(true);
    const { sent, remaining } = await sync.sync();
    setBusy(false);
    if (sent > 0 && remaining === 0) onSent();
    else await load();
  };
  const row = (s: OfflineSale, key: string) => (
    <Row
      key={key}
      title={t('merchant.offline.when', {
        time: formatDate(s.recordedAt, language, 'time'),
        customer: s.customerPhone
          ? toLocal(s.customerPhone)
          : t('merchant.offline.walkIn'),
      })}
      detail={t('merchant.offline.items', {
        count: s.lines.reduce((sum, l) => sum + l.quantity, 0),
        method: t(METHOD_KEY[s.paymentMethod]),
      })}
      note={formatNaira(s.totalKobo)}
    />
  );
  return (
    <Screen
      title={t('merchant.offline.listTitle')}
      footer={
        items && items.length > 0 ? (
          <Button
            label={t('merchant.offline.send')}
            onPress={send}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        ) : undefined
      }
    >
      {!items ? (
        <StateView status="loading" />
      ) : (
        <>
          <Body>{t('merchant.offline.count', { count: items.length })}</Body>
          {items.map((i) => row(i.payload, i.id))}
          {items.length > 0 ? (
            <Body muted>{t('merchant.offline.auto')}</Body>
          ) : null}
          {refused.length > 0 ? (
            <Body>
              {t('merchant.offline.refused', { count: refused.length })}
            </Body>
          ) : null}
          {refused.map((s) => row(s, s.clientSaleId))}
        </>
      )}
    </Screen>
  );
}

export function SyncDone({
  sync,
  onCode,
  onBack,
}: {
  sync: SalesSync;
  onCode: (a: AwaitingCode) => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('merchant.offline.sent')}
      footer={
        <Button label={t('merchant.offline.back')} onPress={onBack} fullWidth />
      }
    >
      <Body>
        {t('merchant.offline.sentBody', { count: sync.lastSent.length })}
      </Body>
      {sync.awaitingCode.map((a) => (
        <Row
          key={a.sale.id}
          title={t('merchant.offline.codeFor', { phone: toLocal(a.phone) })}
          detail={formatNaira(a.sale.totalKobo)}
          onPress={() => onCode(a)}
        />
      ))}
    </Screen>
  );
}

// The customer reads back the code sent to their phone when the offline sale reached Chappi.
export function OfflineCode({
  till,
  awaiting,
  onDone,
}: {
  till: Till;
  awaiting: AwaitingCode;
  onDone: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<'wrong_code' | 'error' | null>(null);
  const confirm = async () => {
    till.sale = awaiting.sale;
    const result = await till.confirmPhoneCode(code);
    setProblem(result);
    if (!result) onDone();
  };
  return (
    <Screen
      title={t('merchant.offline.codeFor', { phone: toLocal(awaiting.phone) })}
      footer={
        <Button
          label={t('merchant.phone.confirm')}
          onPress={confirm}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.offline.codeBody')}</Body>
      <Field
        label={t('merchant.handover.code')}
        value={code}
        onChange={setCode}
        keyboard="number-pad"
        error={
          problem === 'wrong_code'
            ? t('merchant.phone.wrongCode')
            : problem
              ? t('state.error')
              : undefined
        }
      />
    </Screen>
  );
}
