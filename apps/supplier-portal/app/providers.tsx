'use client';
import type { ReactNode } from 'react';
import { BROWSER_CONFIG, PortalProvider } from '../src/portal.js';
import { Shell } from '../src/Shell.js';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <PortalProvider config={BROWSER_CONFIG}>
      <Shell>{children}</Shell>
    </PortalProvider>
  );
}
