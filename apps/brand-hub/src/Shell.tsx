'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { Button, Card, Field, useT } from '../../../packages/ui/src/index.js';
import { useHub } from './hub.js';
import type { SignInProblem } from './session.js';
import { hub } from './styles.js';

export const MENU = [
  { href: '/', key: 'brand.menu.overview' },
  { href: '/campaigns/', key: 'brand.menu.campaigns' },
  { href: '/wallet/', key: 'brand.menu.wallet' },
  { href: '/claims/', key: 'brand.menu.claims' },
] as const;

const PROBLEM = {
  invalid_phone: 'ops.signIn.invalidPhone',
  not_registered: 'ops.signIn.notRegistered',
  wrong_code: 'ops.signIn.wrongCode',
  not_brand: 'brand.signIn.notBrand',
  error: 'state.error',
} as const satisfies Record<SignInProblem, string>;

const LOGO = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/chappi-logo.png`;

export function SignIn() {
  const t = useT();
  const { session, changed } = useHub();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const go = async () => {
    const result = sent ? await session.signIn(code) : await session.sendCode(phone);
    setProblem(result);
    if (result === 'not_brand') setSent(false);
    else if (!result && !sent) setSent(true);
    else if (!result) changed();
  };
  return (
    <main style={{ ...hub.main, maxWidth: 420, margin: '10vh auto' }}>
      <img src={LOGO} alt="" style={hub.logo} />
      <h1 style={hub.h1}>{t('brand.signIn.title')}</h1>
      <Card title={t('brand.signIn.card')}>
        <p style={hub.muted}>{t('brand.signIn.body')}</p>
        {sent ? (
          <Field label={t('ops.signIn.code')} value={code} onChange={setCode} inputMode="numeric" error={problem ? t(PROBLEM[problem]) : undefined} />
        ) : (
          <Field label={t('ops.signIn.phone')} value={phone} onChange={setPhone} inputMode="tel" error={problem ? t(PROBLEM[problem]) : undefined} />
        )}
        <Button label={t(sent ? 'ops.signIn.submit' : 'ops.signIn.send')} onPress={go} fullWidth />
      </Card>
    </main>
  );
}

// Every page sits in this frame: the side menu, and the page beside it.
export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const path = usePathname();
  const { signedIn, session, changed } = useHub();
  if (!signedIn) return <SignIn />;
  const here = (href: string) => (href === '/' ? path === '/' || path === '' : path.startsWith(href.replace(/\/$/, '')));
  return (
    <div style={hub.frame}>
      <aside style={hub.aside}>
        <img src={LOGO} alt="" style={hub.logo} />
        <p style={hub.brandName}>{t('brand.menu.title')}</p>
        <nav aria-label={t('brand.menu.label')} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {MENU.map((item) => (
            <Link key={item.href} href={item.href} style={hub.nav(here(item.href))}>
              {t(item.key)}
            </Link>
          ))}
        </nav>
        <div style={{ flex: 1 }} />
        <div style={hub.me}>
          <p style={{ fontSize: 13, fontWeight: 900, margin: 0 }}>{session.me?.name || session.phone}</p>
          <button
            type="button"
            style={hub.link}
            onClick={() => {
              session.signOut();
              changed();
            }}
          >
            {t('brand.signOut')}
          </button>
        </div>
      </aside>
      <main style={hub.main}>{children}</main>
    </div>
  );
}
