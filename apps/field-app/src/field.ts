import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { reach, type FieldSync } from './sync.js';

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
    private readonly sync?: FieldSync,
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

  // With no connection the outcome is kept on the phone and sent later.
  async ownerNotIn(
    prospect: Prospect,
  ): Promise<Prospect | 'saved_offline' | null> {
    return this.outcome(prospect, { outcome: 'owner_not_in' });
  }

  async notInterested(
    prospect: Prospect,
    reason: NotInterestedReason,
  ): Promise<Prospect | 'saved_offline' | null> {
    return this.outcome(prospect, { outcome: 'not_interested', reason });
  }

  private async outcome(
    prospect: Prospect,
    body: S['ProspectOutcome'],
  ): Promise<Prospect | 'saved_offline' | null> {
    const reply = await reach(() =>
      this.api.POST('/v1/field/prospects/{prospectId}/outcome', {
        params: {
          path: { prospectId: prospect.id },
          header: { 'Idempotency-Key': this.newId() },
        },
        body,
      }),
    );
    if (reply === 'offline') {
      if (!this.sync) return null;
      await this.sync.save({
        kind: 'outcome',
        prospectId: prospect.id,
        shopName: prospect.shopName,
        body,
      });
      return 'saved_offline';
    }
    return reply.data ?? null;
  }

  // Audits the agent has open, for the Me screen's count.
  async auditCounts(): Promise<{ done: number; due: number } | null> {
    const { data } = await this.api.GET('/v1/field/audits');
    if (!data) return null;
    const done = data.items.filter((a) => a.status === 'done').length;
    return { done, due: data.items.length };
  }
}
