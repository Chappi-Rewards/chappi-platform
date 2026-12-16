import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Alert } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (k: string) => secure.store.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void secure.store.set(k, v),
  deleteItemAsync: async (k: string) => void secure.store.delete(k),
}));

import { notify, session } from './platform';
import { APP_VERSION, checkForUpdate, fromWebsite, newer } from './updates';
// @ts-expect-error the release script is plain JavaScript
import { manifestFor } from '../scripts/apk-manifest.mjs';

// Tests run from the repository root.
const read = (path: string) =>
  JSON.parse(readFileSync(resolve('apps/shopper-app/src', path), 'utf8'));

describe('the web app', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows messages with the browser alert on the web and the native one on a phone', () => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    notify('Purchase verified', '12 points earned', 'web');
    expect(alert).toHaveBeenCalledWith('Purchase verified\n\n12 points earned');
    const native = vi.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    notify('Purchase verified', '12 points earned', 'android');
    expect(native).toHaveBeenCalledWith(
      'Purchase verified',
      '12 points earned',
    );
  });

  it('keeps the session in browser storage on the web and secure storage on a phone', async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    await session.set('chappi.session', 'web-token', 'web');
    expect(await session.get('chappi.session', 'web')).toBe('web-token');
    await session.remove('chappi.session', 'web');
    expect(await session.get('chappi.session', 'web')).toBeNull();

    await session.set('chappi.session', 'phone-token', 'android');
    expect(secure.store.get('chappi.session')).toBe('phone-token');
    expect(await session.get('chappi.session', 'android')).toBe('phone-token');
    await session.remove('chappi.session', 'android');
    expect(secure.store.has('chappi.session')).toBe(false);
  });

  it('copes with a browser that refuses storage', async () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('localStorage', {
      getItem: refuse,
      setItem: refuse,
      removeItem: refuse,
    });
    await expect(session.set('k', 'v', 'web')).resolves.toBeUndefined();
    expect(await session.get('k', 'web')).toBeNull();
    await expect(session.remove('k', 'web')).resolves.toBeUndefined();
  });

  it('installs to the Home Screen under /app on chappi.store', () => {
    const app = read('../app.json').expo;
    const manifest = read('../public/manifest.webmanifest');
    expect(app.experiments.baseUrl).toBe('/app');
    expect(manifest).toMatchObject({
      name: 'Chappi',
      start_url: '/app/',
      scope: '/app/',
      display: 'standalone',
    });
    expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual([
      '192x192',
      '512x512',
      '512x512',
    ]);
  });
});

describe('the Android app from the website', () => {
  const reply =
    (body: unknown, ok = true) =>
    async () => ({ ok, json: async () => body });
  const manifest = (version: string, playStoreUrl: string | null = null) => ({
    android: {
      version,
      url: 'https://github.com/x/chappi.apk',
      sha256: 'ab',
      sizeBytes: 1,
      playStoreUrl,
    },
  });

  it('is built as an APK for both environments, marked as from the website', () => {
    const builds = read('../eas.json').build;
    for (const name of ['apk-staging', 'apk-production']) {
      expect(builds[name]).toMatchObject({
        android: { buildType: 'apk' },
        env: { EXPO_PUBLIC_DISTRIBUTION: 'website' },
      });
    }
    expect(builds['apk-production'].extends).toBe('production');
    expect(fromWebsite({ EXPO_PUBLIC_DISTRIBUTION: 'website' })).toBe(true);
    expect(fromWebsite({})).toBe(false);
  });

  it('knows its own version', () => {
    expect(APP_VERSION).toBe(read('../app.json').expo.version);
  });

  it('compares versions part by part', () => {
    expect(newer('1.0.10', '1.0.9')).toBe(true);
    expect(newer('1.1', '1.0.9')).toBe(true);
    expect(newer('1.0.0', '1.0.0')).toBe(false);
    expect(newer('0.9.9', '1.0.0')).toBe(false);
  });

  it('offers a newer build from the download page, or the Play Store once it is listed', async () => {
    expect(
      await checkForUpdate(
        reply(manifest('1.0.1')),
        '1.0.0',
        'https://chappi.store/',
      ),
    ).toEqual({
      version: '1.0.1',
      url: 'https://chappi.store/download/',
    });
    const play =
      'https://play.google.com/store/apps/details?id=store.chappi.app';
    expect(
      await checkForUpdate(
        reply(manifest('1.1.0', play)),
        '1.0.0',
        'https://chappi.store',
      ),
    ).toEqual({ version: '1.1.0', url: play });
  });

  it('stays quiet when nothing is newer or nothing can be read', async () => {
    expect(
      await checkForUpdate(
        reply(manifest('1.0.0')),
        '1.0.0',
        'https://chappi.store',
      ),
    ).toBeNull();
    expect(
      await checkForUpdate(
        reply(manifest('2.0.0'), false),
        '1.0.0',
        'https://chappi.store',
      ),
    ).toBeNull();
    expect(
      await checkForUpdate(reply({}), '1.0.0', 'https://chappi.store'),
    ).toBeNull();
    expect(
      await checkForUpdate(reply(manifest('2.0.0')), '1.0.0', undefined),
    ).toBeNull();
    const offline = async () => {
      throw new Error('offline');
    };
    expect(
      await checkForUpdate(offline, '1.0.0', 'https://chappi.store'),
    ).toBeNull();
  });

  it('publishes the file size and fingerprint people can check the download against', () => {
    const apk = Buffer.from('a pretend android package');
    const made = manifestFor(
      apk,
      '1.0.0',
      'https://github.com/Chappi-Rewards/Website/releases/download/v1.0.0/chappi-1.0.0.apk',
    );
    expect(made.android).toMatchObject({
      version: '1.0.0',
      sizeBytes: apk.length,
      playStoreUrl: null,
    });
    expect(made.android.sha256).toBe(
      createHash('sha256').update(apk).digest('hex'),
    );
    expect(() => manifestFor(apk, 'v1', 'https://x')).toThrow(
      'major.minor.patch',
    );
    expect(() => manifestFor(apk, '1.0.0', 'http://x')).toThrow('https');
    expect(() =>
      manifestFor(apk, '1.0.0', 'https://x', 'https://evil.example/app'),
    ).toThrow('play.google.com');
  });
});
