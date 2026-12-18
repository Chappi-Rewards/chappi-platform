'use client';
import { useEffect, useState } from 'react';

// Loads one thing for a screen: data once it arrives, failed when the API could not answer.
export function useLoad<T>(
  fetch: () => Promise<T | null>,
  deps: unknown[] = [],
): {
  data: T | null;
  failed: boolean;
  reload: () => Promise<void>;
  set: (value: T) => void;
} {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = async () => {
    setFailed(false);
    setData(null);
    const found = await fetch();
    setFailed(found === null);
    setData(found);
  };
  useEffect(() => {
    void reload();
  }, deps);
  return { data, failed, reload, set: setData };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const lagosDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Lagos',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// A Lagos calendar day as YYYY-MM-DD, some days before now.
export function lagosDate(now: Date, daysBefore = 0): string {
  return lagosDay.format(new Date(now.getTime() - daysBefore * DAY_MS));
}
