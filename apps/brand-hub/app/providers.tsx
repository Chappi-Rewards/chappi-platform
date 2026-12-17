'use client';
import type { ReactNode } from 'react';
import { BROWSER_CONFIG, HubProvider } from '../src/hub.js';
import { Shell } from '../src/Shell.js';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <HubProvider config={BROWSER_CONFIG}>
      <Shell>{children}</Shell>
    </HubProvider>
  );
}
