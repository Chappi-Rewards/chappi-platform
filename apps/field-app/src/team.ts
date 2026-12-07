import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type FieldTeam = S['FieldTeam'];
export type FieldAgent = S['FieldAgent'];
export type FieldSummary = S['FieldSummary'];
export type FieldHub = S['FieldHub'];

const DAY_MS = 24 * 60 * 60 * 1000;

// A day in Lagos as YYYY-MM-DD, counting on from today.
export function lagosDay(now: Date, daysAhead: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now.getTime() + daysAhead * DAY_MS));
}

// The supervisor's agents and the city manager's month in their city.
export class Team {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  async team(): Promise<FieldTeam | null> {
    const { data } = await this.api.GET('/v1/field/team');
    return data ?? null;
  }

  async agent(agentId: string): Promise<FieldAgent | null> {
    const { data } = await this.api.GET('/v1/field/team/{agentId}', {
      params: { path: { agentId } },
    });
    return data ?? null;
  }

  // The supervisor goes out with the agent on that day.
  async rideAlong(agentId: string, on: string): Promise<FieldAgent | null> {
    const { data } = await this.api.POST(
      '/v1/ops/field/agents/{agentId}/ride-along',
      {
        params: {
          path: { agentId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { on },
      },
    );
    return data ?? null;
  }

  // The city manager's own city; the API answers only for it.
  async city(): Promise<{ summary: FieldSummary; hubs: FieldHub[] } | null> {
    const [summary, hubs] = await Promise.all([
      this.api.GET('/v1/ops/field'),
      this.api.GET('/v1/ops/field/hubs'),
    ]);
    if (!summary.data || !hubs.data) return null;
    return { summary: summary.data, hubs: hubs.data.items };
  }
}
