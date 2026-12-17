'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { AgentView } from '../../../src/FieldCities.js';

// One item, by ?id=, so the app exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <AgentView agentId={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
