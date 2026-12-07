'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useConsole } from '../src/console.js';
import { sectionsFor } from '../src/nav.js';

// The first section the person may use; the Shell shows sign-in until they are signed in.
export default function Home() {
  const router = useRouter();
  const { session } = useConsole();
  useEffect(() => {
    const first = sectionsFor((a) => session.can(a))[0];
    if (first) router.replace(first.href);
  }, []);
  return null;
}
