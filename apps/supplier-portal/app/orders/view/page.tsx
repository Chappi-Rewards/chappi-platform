'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { OrderView } from '../../../src/Orders.js';

// One item, by ?id=, so the app exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <OrderView orderId={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
