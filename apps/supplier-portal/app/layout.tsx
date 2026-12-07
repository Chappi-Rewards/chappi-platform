import type { ReactNode } from 'react';
import { Providers } from './providers.js';

export const metadata = { title: 'Chappi for Distributors' };
export const viewport = { width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
