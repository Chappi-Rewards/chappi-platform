'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { TicketView } from '../../../src/TicketView.js';

// One item, by ?id=, so the app exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <TicketView ticketId={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
