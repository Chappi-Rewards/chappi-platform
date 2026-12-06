import { OFFLINE_UNSYNCED_SALES_MAX_DAYS } from '../../config/params.js';

// Persistent storage behind the queue and cache. Apps back it with expo-sqlite (U01);
// tests use MemoryStore.
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();
  async get(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }
  async set(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
}

export interface QueuedItem<T> {
  id: string;
  createdAt: string;
  attempts: number;
  payload: T;
}

// 'sent' removes the item; 'retry' keeps it and stops this flush so order is preserved.
export type SendResult = 'sent' | 'retry';

const DAY_MS = 24 * 60 * 60 * 1000;

// Actions taken offline, such as sales, wait here in order until they reach the server.
// Each item gets its ID on the phone, so the server records an item sent twice only once.
// Nothing is dropped: items older than the offline limit are reported, never deleted.
export class OfflineQueue<T> {
  private flushing: Promise<{ sent: number; remaining: number }> | null = null;
  private writes: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly store: KeyValueStore,
    private readonly name: string,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {}

  private key(): string {
    return `queue:${this.name}`;
  }

  async pending(): Promise<QueuedItem<T>[]> {
    const raw = await this.store.get(this.key());
    return raw ? (JSON.parse(raw) as QueuedItem<T>[]) : [];
  }

  private async save(items: QueuedItem<T>[]): Promise<void> {
    await this.store.set(this.key(), JSON.stringify(items));
  }

  // Read-modify-write steps run one at a time, so a sale saved during a flush is never lost.
  private exclusive<R>(step: () => Promise<R>): Promise<R> {
    const next = this.writes.then(step);
    this.writes = next.catch(() => undefined);
    return next;
  }

  enqueue(payload: T): Promise<QueuedItem<T>> {
    return this.exclusive(async () => {
      const item: QueuedItem<T> = {
        id: this.newId(),
        createdAt: this.now().toISOString(),
        attempts: 0,
        payload,
      };
      await this.save([...(await this.pending()), item]);
      return item;
    });
  }

  // True once the oldest unsent item passes the offline limit: the app must stop taking
  // offline actions and ask the user to connect.
  async overLimit(): Promise<boolean> {
    const [oldest] = await this.pending();
    if (!oldest) return false;
    return (
      this.now().getTime() - Date.parse(oldest.createdAt) >
      OFFLINE_UNSYNCED_SALES_MAX_DAYS * DAY_MS
    );
  }

  flush(
    send: (item: QueuedItem<T>) => Promise<SendResult>,
  ): Promise<{ sent: number; remaining: number }> {
    if (!this.flushing) {
      this.flushing = this.drain(send).finally(() => {
        this.flushing = null;
      });
    }
    return this.flushing;
  }

  private async drain(send: (item: QueuedItem<T>) => Promise<SendResult>) {
    const items = await this.pending();
    let sent = 0;
    while (sent < items.length) {
      const item = items[sent];
      let result: SendResult;
      try {
        result = await send(item);
      } catch {
        result = 'retry';
      }
      if (result === 'retry') {
        item.attempts += 1;
        break;
      }
      sent += 1;
    }
    const remaining = items.slice(sent);
    return this.exclusive(async () => {
      // Items enqueued while this flush ran are kept after the ones still waiting.
      const added = (await this.pending()).slice(items.length);
      await this.save([...remaining, ...added]);
      return { sent, remaining: remaining.length + added.length };
    });
  }
}

// The last copy of server data (a shop's offers, today's orders) for reading offline.
export class OfflineCache<T> {
  constructor(
    private readonly store: KeyValueStore,
    private readonly name: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async save(value: T): Promise<void> {
    await this.store.set(
      `cache:${this.name}`,
      JSON.stringify({ savedAt: this.now().toISOString(), value }),
    );
  }

  async load(): Promise<{ savedAt: string; value: T } | null> {
    const raw = await this.store.get(`cache:${this.name}`);
    return raw ? (JSON.parse(raw) as { savedAt: string; value: T }) : null;
  }
}
