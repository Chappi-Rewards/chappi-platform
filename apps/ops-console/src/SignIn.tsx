'use client';
import { useState } from 'react';
import { Button, Card, Field, useT } from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import type { SignInProblem } from './session.js';
import { page } from './styles.js';

const PROBLEM = {
  invalid_phone: 'ops.signIn.invalidPhone',
  not_registered: 'ops.signIn.notRegistered',
  wrong_code: 'ops.signIn.wrongCode',
  not_ops: 'ops.signIn.notOps',
  error: 'state.error',
} as const satisfies Record<SignInProblem, string>;

export function SignIn() {
  const t = useT();
  const { session, changed } = useConsole();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const result = sent
      ? await session.signIn(code)
      : await session.sendCode(phone);
    setBusy(false);
    setProblem(result);
    if (result === 'not_ops') setSent(false);
    else if (!result && !sent) setSent(true);
    else if (!result) changed();
  };
  return (
    <main style={page.signIn}>
      <Card title={t('ops.signIn.title')}>
        {sent ? (
          <Field
            label={t('ops.signIn.code')}
            value={code}
            onChange={setCode}
            inputMode="numeric"
            error={problem ? t(PROBLEM[problem]) : undefined}
          />
        ) : (
          <Field
            label={t('ops.signIn.phone')}
            value={phone}
            onChange={setPhone}
            inputMode="tel"
            error={problem ? t(PROBLEM[problem]) : undefined}
          />
        )}
        <Button
          label={t(sent ? 'ops.signIn.submit' : 'ops.signIn.send')}
          onPress={go}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
        <p style={page.muted}>{t('ops.signIn.audit')}</p>
      </Card>
    </main>
  );
}
