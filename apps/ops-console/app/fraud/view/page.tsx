'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { FraudCaseView } from '../../../src/Fraud.js';

// One item, by ?id=, so the app exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <FraudCaseView caseId={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
