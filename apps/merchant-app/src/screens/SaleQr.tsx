import { useEffect, useState } from 'react';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { QrCode } from '../QrCode.js';
import type { Till } from '../till.js';
import { Body, Screen, TextLink } from '../ui.js';

// How often the till checks whether the customer has scanned. Not a business rule: the QR's
// own lifetime is SALE_QR_EXPIRY_MINUTES, set on the server.
const CHECK_EVERY_MS = 2000;

export function secondsLeft(expiresAt: string, now: number): number {
  return Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000));
}

export function SaleQr({
  till,
  onVerified,
  onUsePhone,
  onFinish,
}: {
  till: Till;
  onVerified: () => void;
  onUsePhone: () => void;
  onFinish: () => void;
}) {
  const t = useT();
  const sale = till.sale!;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(async () => {
      setNow(Date.now());
      const latest = await till.refresh();
      if (latest?.status === 'verified') onVerified();
    }, CHECK_EVERY_MS);
    return () => clearInterval(timer);
  }, [sale.id]);

  const left = sale.qr ? secondsLeft(sale.qr.expiresAt, now) : 0;
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <Screen
      title={t('merchant.qr.title')}
      footer={
        <>
          <Button
            label={t('merchant.qr.noApp')}
            onPress={onUsePhone}
            kind="secondary"
            fullWidth
          />
          <TextLink label={t('merchant.qr.finish')} onPress={onFinish} />
        </>
      }
    >
      <Body>
        {t('merchant.qr.body', { points: formatCount(sale.pointsEarned) })}
      </Body>
      {sale.qr && left > 0 ? (
        <>
          <QrCode
            value={sale.qr.token}
            size={260}
            label={t('merchant.qr.label', {
              amount: formatNaira(sale.totalKobo),
            })}
          />
          <Body muted>{t('merchant.qr.closes', { time })}</Body>
        </>
      ) : (
        <Body>{t('merchant.qr.closed')}</Body>
      )}
    </Screen>
  );
}

export function CustomerPhone({
  till,
  onVerified,
}: {
  till: Till;
  onVerified: () => void;
}) {
  const t = useT();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<
    'invalid_phone' | 'wrong_code' | 'error' | null
  >(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    const result = await till.sendPhoneCode(phone);
    setBusy(false);
    setProblem(result);
    setSent(!result);
  };
  const confirm = async () => {
    setBusy(true);
    const result = await till.confirmPhoneCode(code);
    setBusy(false);
    setProblem(result);
    if (!result) onVerified();
  };
  const message = {
    invalid_phone: t('merchant.signIn.invalidPhone'),
    wrong_code: t('merchant.phone.wrongCode'),
    error: t('state.error'),
  };
  return (
    <Screen
      title={t('merchant.phone.title')}
      footer={
        <Button
          label={sent ? t('merchant.phone.confirm') : t('merchant.phone.send')}
          onPress={sent ? confirm : send}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.phone.body')}</Body>
      <Field
        label={t('merchant.phone.label')}
        value={phone}
        onChange={setPhone}
        keyboard="phone-pad"
        error={!sent && problem ? message[problem] : undefined}
      />
      {sent ? (
        <Field
          label={t('merchant.phone.code')}
          value={code}
          onChange={setCode}
          keyboard="number-pad"
          error={problem ? message[problem] : undefined}
        />
      ) : null}
    </Screen>
  );
}
