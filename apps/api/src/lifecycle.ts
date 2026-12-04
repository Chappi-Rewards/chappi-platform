import type { Pool } from 'pg';
import { runRelay, schemas, type Subscriber } from './events.js';
import { log } from './logging.js';

export class RelayLifecycle {
  private readonly controller = new AbortController();
  private readonly workers: Promise<void>[] = [];
  private active = 0;
  private stopping = false;

  constructor(
    private readonly pool: Pool,
    private readonly subscribers: Partial<Record<(typeof schemas)[number], Subscriber[]>> = {},
  ) {}

  start(): void {
    if (this.workers.length || this.stopping) throw new Error('Relay has already started or stopped');
    for (const schema of schemas) {
      this.active++;
      const worker = runRelay(this.pool, schema, this.subscribers[schema] ?? [], this.controller.signal)
        .catch((error: unknown) => {
          log('error', 'Relay stopped unexpectedly', { schema, error: String(error) });
        })
        .finally(() => { this.active--; });
      this.workers.push(worker);
    }
  }

  get running(): boolean {
    return !this.stopping && this.active === schemas.length;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.controller.abort();
    await Promise.all(this.workers);
  }
}

export async function ready(
  pool: { query(sql: string): Promise<unknown> },
  redis: { status: string; ping(): Promise<unknown> },
  relay: Pick<RelayLifecycle, 'running'>,
): Promise<boolean> {
  if (!relay.running || redis.status !== 'ready') return false;
  try {
    await Promise.all([pool.query('SELECT 1'), redis.ping()]);
    return relay.running && redis.status === 'ready';
  } catch (error) {
    log('error', 'Readiness dependency check failed', { error: String(error) });
    return false;
  }
}
