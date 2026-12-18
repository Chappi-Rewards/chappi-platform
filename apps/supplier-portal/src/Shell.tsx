'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button, Card, Field, useT } from '../../../packages/ui/src/index.js';
import { usePortal } from './portal.js';
import type { SignInProblem } from './session.js';
import { page } from './styles.js';

// The design's five tabs; Price list, Brand offers, Reps and What brands see sit under More.
export const TABS = [
  { href: '/orders', key: 'dist.tab.orders' },
  { href: '/deliveries', key: 'dist.tab.deliveries' },
  { href: '/money', key: 'dist.tab.money' },
  { href: '/shops', key: 'dist.tab.shops' },
  { href: '/more', key: 'dist.tab.more' },
] as const;

const PROBLEM = {
  invalid_phone: 'ops.signIn.invalidPhone',
  not_registered: 'ops.signIn.notRegistered',
  wrong_code: 'ops.signIn.wrongCode',
  not_distributor: 'dist.signIn.notDistributor',
  error: 'state.error',
} as const satisfies Record<SignInProblem, string>;

export function SignIn() {
  const t = useT();
  const { session, changed } = usePortal();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const go = async () => {
    const result = sent
      ? await session.signIn(code)
      : await session.sendCode(phone);
    setProblem(result);
    if (result === 'not_distributor') setSent(false);
    else if (!result && !sent) setSent(true);
    else if (!result) changed();
  };
  return (
    <main style={page.main}>
      <Card title={t('dist.signIn.title')}>
        <p style={page.muted}>{t('dist.signIn.body')}</p>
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
          fullWidth
        />
      </Card>
    </main>
  );
}

// Every page sits in this frame: the portal's tabs at the bottom, as on a phone.
export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const path = usePathname();
  const { signedIn } = usePortal();
  return (
    <div style={page.frame}>
      {signedIn ? <main style={page.main}>{children}</main> : <SignIn />}
      {signedIn ? (
        <nav style={page.tabs} aria-label={t('dist.tabs')}>
          {TABS.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              style={{
                ...page.tab,
                ...(path.startsWith(tab.href) ? page.tabOn : {}),
              }}
            >
              {t(tab.key)}
            </Link>
          ))}
        </nav>
      ) : null}
    </div>
  );
}
