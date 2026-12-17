'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CampaignView } from '../../src/Campaigns.js';

// One campaign, by ?id=, so the hub exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return <CampaignView id={id} />;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
