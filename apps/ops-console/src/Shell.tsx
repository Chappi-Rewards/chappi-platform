'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Button, useT } from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import { sectionsFor } from './nav.js';
import { SignIn } from './SignIn.js';
import { page } from './styles.js';

const ROLE = {
  ops_support: 'ops.role.support',
  ops_fraud: 'ops.role.fraud',
  ops_finance: 'ops.role.finance',
  ops_admin: 'ops.role.admin',
} as const;

// Every console page sits in this frame: the sections the person's roles allow, and who they are.
export function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const path = usePathname();
  const { session, signedIn, changed } = useConsole();
  if (!signedIn) return <SignIn />;
  const sections = sectionsFor((a) => session.can(a));
  return (
    <div style={page.frame}>
      <nav style={page.nav} aria-label={t('ops.nav.label')}>
        {sections.map((s) => (
          <Link
            key={s.href}
            href={s.href}
            style={{
              ...page.navLink,
              ...(path.startsWith(s.href) ? page.navOn : {}),
            }}
          >
            {t(s.key)}
          </Link>
        ))}
        <div style={page.who}>
          <p style={page.body}>{session.me?.name}</p>
          <p style={page.muted}>
            {session.roles.map((r) => t(ROLE[r])).join(', ')}
          </p>
          <Button
            label={t('ops.signOut')}
            kind="quiet"
            onPress={() => {
              session.signOut();
              changed();
            }}
          />
        </div>
      </nav>
      <main style={page.main}>
        {sections.length === 0 ? (
          <p style={page.body}>{t('ops.nav.nothing')}</p>
        ) : (
          children
        )}
      </main>
    </div>
  );
}
