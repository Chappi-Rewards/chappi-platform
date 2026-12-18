'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ShopView } from '../../../src/Shops.js';

// One item, by ?id=, so the portal exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <ShopView storeId={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
