import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { Text } from 'react-native';
import { OFFLINE_UNSYNCED_SALES_MAX_DAYS } from '../../config/params.js';
import { Translator, type LanguagePack } from '../../i18n/src/index.mjs';
import {
  compressPhoto,
  I18nProvider,
  LanguagePicker,
  List,
  LIST_TUNING,
  MemoryStore,
  OfflineCache,
  OfflineQueue,
  planResize,
  SyncBadge,
  type ImageCompressor,
} from './index.js';

function render(element: ReactElement, translator = new Translator()): string {
  return renderToStaticMarkup(
    <I18nProvider translator={translator}>{element}</I18nProvider>,
  );
}

function clock(start = '2026-12-06T08:00:00Z') {
  let now = new Date(start);
  return {
    now: () => now,
    advanceDays: (d: number) =>
      (now = new Date(now.getTime() + d * 86_400_000)),
  };
}

describe('offline queue', () => {
  it('sends in order, stops at the first failure and keeps the rest', async () => {
    let n = 0;
    const queue = new OfflineQueue<{ total: number }>(
      new MemoryStore(),
      'sales',
      undefined,
      () => `sale-${++n}`,
    );
    for (const total of [100, 200, 300]) await queue.enqueue({ total });
    const seen: string[] = [];
    const result = await queue.flush(async (item) => {
      seen.push(item.id);
      return item.id === 'sale-2' ? 'retry' : 'sent';
    });
    expect(seen).toEqual(['sale-1', 'sale-2']);
    expect(result).toEqual({ sent: 1, remaining: 2 });
    const left = await queue.pending();
    expect(left.map((i) => i.id)).toEqual(['sale-2', 'sale-3']);
    expect(left[0].attempts).toBe(1);
    expect(await queue.flush(async () => 'sent')).toEqual({
      sent: 2,
      remaining: 0,
    });
  });

  it('treats a thrown send as a retry and keeps sales saved during a flush', async () => {
    let n = 0;
    const queue = new OfflineQueue<string>(
      new MemoryStore(),
      'sales',
      undefined,
      () => `id-${++n}`,
    );
    await queue.enqueue('a');
    const flushing = queue.flush(async () => {
      await queue.enqueue('b');
      throw new Error('network down');
    });
    expect(queue.flush(async () => 'sent')).toBe(flushing);
    expect(await flushing).toEqual({ sent: 0, remaining: 2 });
    expect((await queue.pending()).map((i) => i.payload)).toEqual(['a', 'b']);
  });

  it('reports, and never drops, sales older than the offline limit', async () => {
    const time = clock();
    const queue = new OfflineQueue<string>(
      new MemoryStore(),
      'sales',
      time.now,
    );
    expect(await queue.overLimit()).toBe(false);
    await queue.enqueue('old');
    time.advanceDays(OFFLINE_UNSYNCED_SALES_MAX_DAYS);
    expect(await queue.overLimit()).toBe(false);
    time.advanceDays(1);
    expect(await queue.overLimit()).toBe(true);
    expect(await queue.pending()).toHaveLength(1);
  });

  it('caches the last server copy with the time it was saved', async () => {
    const time = clock();
    const cache = new OfflineCache<{ offers: number }>(
      new MemoryStore(),
      'offers',
      time.now,
    );
    expect(await cache.load()).toBeNull();
    await cache.save({ offers: 212 });
    expect(await cache.load()).toEqual({
      savedAt: '2026-12-06T08:00:00.000Z',
      value: { offers: 212 },
    });
  });
});

describe('photo compression', () => {
  const limits = { maxEdgePx: 1280, quality: 0.7 };

  it('fits the longest edge, keeps the shape and never enlarges', () => {
    expect(planResize(4000, 3000, limits)).toEqual({
      width: 1280,
      height: 960,
      quality: 0.7,
    });
    expect(planResize(3000, 4000, limits)).toEqual({
      width: 960,
      height: 1280,
      quality: 0.7,
    });
    expect(planResize(800, 600, limits)).toEqual({
      width: 800,
      height: 600,
      quality: 0.7,
    });
    expect(() => planResize(0, 10, limits)).toThrow(RangeError);
    expect(() => planResize(10, 10, { maxEdgePx: 1280, quality: 1.5 })).toThrow(
      RangeError,
    );
    expect(() => planResize(10, 10, { maxEdgePx: 12.5, quality: 0.5 })).toThrow(
      RangeError,
    );
  });

  it('passes the plan to the compressor adapter', async () => {
    const fake: ImageCompressor = {
      compress: async (photo, target) => ({
        uri: `${photo.uri}#small`,
        width: target.width,
        height: target.height,
        bytes: 1,
      }),
    };
    const out = await compressPhoto(
      fake,
      { uri: 'file://shop.jpg', width: 4000, height: 3000 },
      limits,
    );
    expect(out).toEqual({
      uri: 'file://shop.jpg#small',
      width: 1280,
      height: 960,
      bytes: 1,
    });
  });
});

describe('list, sync badge and language picker', () => {
  it('lists rows with low-end tuning and shows states', () => {
    expect(LIST_TUNING.windowSize).toBeLessThanOrEqual(5);
    const rows = render(
      <List
        data={['a', 'b']}
        keyOf={(x) => x}
        itemHeight={56}
        renderItem={(x) => <Text>{`row-${x}`}</Text>}
      />,
    );
    expect(rows).toContain('row-a');
    expect(rows).toContain('row-b');
    expect(
      render(
        <List
          data={[]}
          keyOf={(x: string) => x}
          renderItem={() => <Text>{'x'}</Text>}
        />,
      ),
    ).toContain('Nothing here yet');
    expect(
      render(
        <List
          data={['a']}
          status="offline"
          onRetry={() => undefined}
          keyOf={(x) => x}
          renderItem={() => <Text>{'x'}</Text>}
        />,
      ),
    ).toContain('Try again');
  });

  it('says plainly whether offline sales have synced', () => {
    expect(render(<SyncBadge online syncing={false} pending={0} />)).toContain(
      'Everything is up to date',
    );
    expect(
      render(<SyncBadge online={false} syncing={false} pending={0} />),
    ).toContain('You are offline');
    expect(
      render(<SyncBadge online={false} syncing={false} pending={1} />),
    ).toContain('1 item waiting to sync');
    expect(
      render(<SyncBadge online syncing={false} pending={1250} />),
    ).toContain('1,250 items waiting to sync');
    expect(render(<SyncBadge online syncing pending={3} />)).toContain(
      'Syncing',
    );
  });

  it('lists packs by name and marks the current one', async () => {
    const test: LanguagePack = {
      meta: { code: 'tt', name: 'Test', locale: 'en-NG' },
      strings: { 'settings.language': 'tt-language' },
    };
    const translator = new Translator();
    translator.addPack(test);
    const before = render(<LanguagePicker />, translator);
    for (const name of ['English', 'Hausa', 'Test'])
      expect(before).toContain(`>${name}<`);
    expect(before).toMatch(/aria-checked="true"[^>]*>(<[^>]+>)*English</);
    await translator.setLanguage('tt');
    expect(render(<LanguagePicker />, translator)).toContain('tt-language');
  });
});
