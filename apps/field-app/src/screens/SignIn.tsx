import { useState } from 'react';
import {
  Button,
  Field,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Session, SignInProblem } from '../session.js';
import { Body, Screen } from '../ui.js';

const PROBLEM = {
  invalid_phone: 'field.signIn.invalidPhone',
  not_registered: 'field.signIn.notRegistered',
  wrong_code: 'field.code.wrong',
  not_field: 'field.signIn.notField',
  error: 'state.error',
} as const satisfies Record<SignInProblem, string>;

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
      title={t('field.signIn.title')}
      footer={
        <Button
          label={t('field.signIn.send')}
          onPress={send}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('field.signIn.body')}</Body>
      <Field
        label={t('field.signIn.phone')}
        value={phone}
        onChange={setPhone}
        keyboard="phone-pad"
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
    if (result === 'not_field') onBack();
  };
  return (
    <Screen
      title={t('field.code.title')}
      footer={
        <Button
          label={t('action.continue')}
          onPress={go}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('field.code.body', { phone: session.phone ?? '' })}</Body>
      <Field
        label={t('field.code.label')}
        value={code}
        onChange={setCode}
        keyboard="number-pad"
        error={problem ? t(PROBLEM[problem]) : undefined}
      />
    </Screen>
  );
}
