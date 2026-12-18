'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { PayDayView } from '../../../src/Money.js';

// One item, by ?id=, so the portal exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <PayDayView day={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
