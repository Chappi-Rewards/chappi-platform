'use client';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CITIES, type City } from '../../../src/fieldops.js';
import { Checklist } from '../../../src/FieldCities.js';

// One item, by ?id=, so the app exports as a static site.
function ById() {
  const id = useSearchParams().get('id') ?? '';
  return CITIES.includes(id as City) ? <Checklist city={id as City} /> : null;
}

export default function Page() {
  return (
    <Suspense>
      <ById />
    </Suspense>
  );
}
