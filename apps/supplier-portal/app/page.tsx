'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { TABS } from '../src/Shell.js';

// The first tab; the Shell shows sign-in until the person is signed in.
export default function Home() {
  const router = useRouter();
  useEffect(() => {
    router.replace(TABS[0].href);
  }, []);
  return null;
}
