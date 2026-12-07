import { PAYOUT_RUN_APPROVALS } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type PayoutRun = S['PayoutRun'];
export type AuditEntry = S['AuditEntry'];

// The daily payout runs, which go to the bank only after two different people approve them,
// and the audit log of every console action.
export class Finance {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  async runs(): Promise<PayoutRun[] | null> {
    const { data } = await this.api.GET('/v1/ops/payout-runs');
    return data ? data.items : null;
  }

  // Approvals still needed before the run goes to the bank.
  static left(run: PayoutRun): number {
    return Math.max(0, PAYOUT_RUN_APPROVALS - run.approvals.length);
  }

  async approve(
    run: PayoutRun,
    myId: string,
  ): Promise<PayoutRun | 'already_approved' | 'sent' | null> {
    if (run.status === 'sent') return 'sent';
    if (run.approvals.includes(myId)) return 'already_approved';
    const { data } = await this.api.POST(
      '/v1/ops/payout-runs/{runId}/approve',
      {
        params: {
          path: { runId: run.id },
          header: { 'Idempotency-Key': this.newId() },
        },
      },
    );
    return data ?? null;
  }

  async auditLog(
    cursor?: string,
  ): Promise<{ items: AuditEntry[]; nextCursor: string | null } | null> {
    const { data } = await this.api.GET('/v1/ops/audit-log', {
      params: { query: { cursor } },
    });
    return data ?? null;
  }
}
