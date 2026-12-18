import { useState } from 'react';
import {
  Button,
  Field,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Session, SignInProblem } from '../session.js';
import { Body, Screen } from '../ui.js';

const PROBLEM = {
  invalid_phone: 'merchant.signIn.invalidPhone',
  not_registered: 'merchant.signIn.notRegistered',
  wrong_code: 'merchant.code.wrong',
  error: 'state.error',
} as const;

export function SignIn({
  session,
  onSent,
}: {
  session: Session;
  onSent: () => void;
}) {
  const t = useT();
  const [phone, setPhone] = useState('');
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    const result = await session.sendCode(phone);
    setBusy(false);
    setProblem(result);
    if (!result) onSent();
  };
  return (
    <Screen
      title={t('merchant.signIn.title')}
      footer={
        <Button
          label={t('merchant.signIn.send')}
          onPress={send}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.signIn.body')}</Body>
      <Field
        label={t('merchant.signIn.phone')}
        value={phone}
        onChange={setPhone}
        keyboard="phone-pad"
        hint={t('merchant.signIn.hint')}
        error={problem ? t(PROBLEM[problem]) : undefined}
      />
    </Screen>
  );
}

export function EnterCode({
  session,
  onSignedIn,
  onBack,
}: {
  session: Session;
  onSignedIn: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const result = await session.signIn(code);
    setBusy(false);
    setProblem(result);
    if (!result) onSignedIn();
  };
  return (
    <Screen
      title={t('merchant.code.title')}
      footer={
        <>
          <Button
            label={t('action.continue')}
            onPress={go}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
          <Button
            label={t('merchant.code.changeNumber')}
            onPress={onBack}
            kind="quiet"
            fullWidth
          />
        </>
      }
    >
      <Body>{t('merchant.code.body', { phone: session.phone ?? '' })}</Body>
      <Field
        label={t('merchant.code.label')}
        value={code}
        onChange={setCode}
        keyboard="number-pad"
        error={problem ? t(PROBLEM[problem]) : undefined}
      />
    </Screen>
  );
}
