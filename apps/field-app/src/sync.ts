import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type {
  KeyValueStore,
  QueuedItem,
} from '../../../packages/mobile-core/src/offline.js';
import { OfflineQueue } from '../../../packages/mobile-core/src/offline.js';

type S = components['schemas'];

// A photo not yet sent: its JPEG stays on the phone until there is a connection.
export const PENDING = 'pending:';
export const isPending = (photo: string) => photo.startsWith(PENDING);

// Field work done with no connection. Each job carries its own key, so a job sent twice is
// recorded once.
export type FieldJob = { key: string; shopName: string } & (
  | { kind: 'outcome'; prospectId: string; body: S['ProspectOutcome'] }
  | { kind: 'visit'; storeId: string; actions: S['FollowUpAction'][] }
  | {
      kind: 'audit';
      auditId: string;
      body: Omit<S['AuditSubmission'], 'photoUrls'>;
      photos: string[];
    }
);

// A job before it gets its key; Omit spread over each kind so their own fields stay.
export type NewFieldJob = FieldJob extends infer J
  ? J extends FieldJob
    ? Omit<J, 'key'>
    : never
  : never;

// Calls Chappi, telling a missing connection or a server failure apart from an answer.
export async function reach<T extends { response: Response }>(
  call: () => Promise<T>,
): Promise<T | 'offline'> {
  try {
    const reply = await call();
    return reply.response.status >= 500 ? 'offline' : reply;
  } catch {
    return 'offline';
  }
}

export interface FieldSyncState {
  online: boolean;
  syncing: boolean;
  pending: number;
}

// Sends field work saved offline, oldest first. Chappi refusing a job moves it to its own list
// for support; nothing is deleted.
export class FieldSync {
  private readonly queue: OfflineQueue<FieldJob>;
  private readonly refusedQueue: OfflineQueue<FieldJob>;
  private listeners = new Set<() => void>();
  state: FieldSyncState = { online: true, syncing: false, pending: 0 };
  lastSent: FieldJob[] = [];

  constructor(
    private readonly api: ChappiApi,
    store: KeyValueStore,
    userId: string,
    private readonly newId: () => string,
  ) {
    this.queue = new OfflineQueue<FieldJob>(
      store,
      `field:${userId}`,
      undefined,
      newId,
    );
    this.refusedQueue = new OfflineQueue<FieldJob>(
      store,
      `field-refused:${userId}`,
      undefined,
      newId,
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(change: Partial<FieldSyncState>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  async save(job: NewFieldJob): Promise<void> {
    await this.queue.enqueue({ ...job, key: `field-${this.newId()}` });
    this.set({ pending: (await this.queue.pending()).length, online: false });
  }

  pending(): Promise<QueuedItem<FieldJob>[]> {
    return this.queue.pending();
  }

  async refused(): Promise<FieldJob[]> {
    return (await this.refusedQueue.pending()).map((i) => i.payload);
  }

  async refresh(): Promise<void> {
    this.set({ pending: (await this.queue.pending()).length });
  }

  async sync(): Promise<{ sent: number; remaining: number }> {
    this.set({ syncing: true });
    this.lastSent = [];
    const result = await this.queue.flush((item) => this.send(item.payload));
    this.set({ syncing: false, pending: result.remaining });
    return result;
  }

  private async send(job: FieldJob): Promise<'sent' | 'retry'> {
    const reply = await this.call(job);
    if (reply === 'offline') {
      this.set({ online: false });
      return 'retry';
    }
    this.set({ online: true });
    if (reply.response.ok) this.lastSent.push(job);
    else await this.refusedQueue.enqueue(job);
    return 'sent';
  }

  private async call(
    job: FieldJob,
  ): Promise<{ response: Response } | 'offline'> {
    const key = { 'Idempotency-Key': job.key };
    switch (job.kind) {
      case 'outcome':
        return reach(() =>
          this.api.POST('/v1/field/prospects/{prospectId}/outcome', {
            params: { path: { prospectId: job.prospectId }, header: key },
            body: job.body,
          }),
        );
      case 'visit':
        return reach(() =>
          this.api.POST('/v1/field/follow-ups/{storeId}/visits', {
            params: { path: { storeId: job.storeId }, header: key },
            body: { actions: job.actions },
          }),
        );
      case 'audit': {
        // Photos go first, each under its own key, so a retry never stores one twice.
        const photoUrls: string[] = [];
        for (const [i, photo] of job.photos.entries()) {
          if (!isPending(photo)) {
            photoUrls.push(photo);
            continue;
          }
          const sent = await reach(() =>
            this.api.POST('/v1/photos', {
              params: {
                header: { 'Idempotency-Key': `${job.key}-photo-${i}` },
              },
              body: {
                contentType: 'image/jpeg',
                dataBase64: photo.slice(PENDING.length),
              },
            }),
          );
          if (sent === 'offline') return 'offline';
          if (!sent.data) return sent;
          photoUrls.push(sent.data.url);
        }
        return reach(() =>
          this.api.POST('/v1/field/audits/{auditId}', {
            params: { path: { auditId: job.auditId }, header: key },
            body: { ...job.body, photoUrls },
          }),
        );
      }
    }
  }
}
