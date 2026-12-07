'use client';
import type { ReactNode } from 'react';
import { BROWSER_CONFIG, ConsoleProvider } from '../src/console.js';
import { Shell } from '../src/Shell.js';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ConsoleProvider config={BROWSER_CONFIG}>
      <Shell>{children}</Shell>
    </ConsoleProvider>
  );
}
