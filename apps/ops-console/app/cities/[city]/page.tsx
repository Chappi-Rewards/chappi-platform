'use client';
import { use } from 'react';
import { CITIES, type City } from '../../../src/fieldops.js';
import { Checklist } from '../../../src/FieldCities.js';

export default function CityPage({
  params,
}: {
  params: Promise<{ city: string }>;
}) {
  const { city } = use(params);
  return CITIES.includes(city as City) ? (
    <Checklist city={city as City} />
  ) : null;
}
