import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type FieldToday = S['FieldToday'];
export type PlanItem = S['PlanItem'];
export type Prospect = S['Prospect'];
export type NotInterestedReason = NonNullable<S['ProspectOutcome']['reason']>;

// The agent's day and the shops on it.
export class Field {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  async today(): Promise<FieldToday | null> {
    const { data } = await this.api.GET('/v1/field/today');
    return data ?? null;
  }

  async prospect(id: string): Promise<Prospect | null> {
    const { data } = await this.api.GET('/v1/field/prospects/{prospectId}', {
      params: { path: { prospectId: id } },
    });
    return data ?? null;
  }

  async ownerNotIn(id: string): Promise<Prospect | null> {
    return this.outcome(id, { outcome: 'owner_not_in' });
  }

  async notInterested(
    id: string,
    reason: NotInterestedReason,
  ): Promise<Prospect | null> {
    return this.outcome(id, { outcome: 'not_interested', reason });
  }

  private async outcome(
    id: string,
    body: S['ProspectOutcome'],
  ): Promise<Prospect | null> {
    const { data } = await this.api.POST(
      '/v1/field/prospects/{prospectId}/outcome',
      {
        params: {
          path: { prospectId: id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body,
      },
    );
    return data ?? null;
  }

  // Audits the agent has open, for the Me screen's count.
  async auditCounts(): Promise<{ done: number; due: number } | null> {
    const { data } = await this.api.GET('/v1/field/audits');
    if (!data) return null;
    const done = data.items.filter((a) => a.status === 'done').length;
    return { done, due: data.items.length };
  }
}
