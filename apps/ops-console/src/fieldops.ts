import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';

type S = components['schemas'];
export type City = S['City'];
export type FieldSummary = S['FieldSummary'];
export type FieldAgent = S['FieldAgent'];
export type FieldHub = S['FieldHub'];
export type CityLaunch = S['CityLaunch'];
export type CityChecklist = S['CityChecklist'];
export type ChecklistItemId = S['ChecklistItemId'];

export const CITIES: City[] = ['abuja', 'kaduna', 'kano'];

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

// The field month by city, its agents and hubs, and each city's launch checklist.
export class FieldOps {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  async month(
    city: City,
  ): Promise<{ summary: FieldSummary; hubs: FieldHub[] } | null> {
    const [summary, hubs] = await Promise.all([
      this.api.GET('/v1/ops/field', { params: { query: { city } } }),
      this.api.GET('/v1/ops/field/hubs', { params: { query: { city } } }),
    ]);
    if (!summary.data || !hubs.data) return null;
    return { summary: summary.data, hubs: hubs.data.items };
  }

  async agent(agentId: string): Promise<FieldAgent | null> {
    const { data } = await this.api.GET('/v1/ops/field/agents/{agentId}', {
      params: { path: { agentId } },
    });
    return data ?? null;
  }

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

  async cities(): Promise<CityLaunch[] | null> {
    const { data } = await this.api.GET('/v1/ops/cities');
    return data ? data.items : null;
  }

  async checklist(city: City): Promise<CityChecklist | null> {
    const { data } = await this.api.GET('/v1/ops/cities/{city}/checklist', {
      params: { path: { city } },
    });
    return data ?? null;
  }

  // Ticking an item off records who did it and how; the distributor item needs the signed minimum.
  async complete(
    city: City,
    itemId: ChecklistItemId,
    note: string,
  ): Promise<CityChecklist | 'too_short' | 'not_ready' | null> {
    if (note.trim().length < 3) return 'too_short';
    const { data, response } = await this.api.POST(
      '/v1/ops/cities/{city}/checklist/{itemId}/done',
      {
        params: {
          path: { city, itemId },
          header: { 'Idempotency-Key': this.newId() },
        },
        body: { note: note.trim() },
      },
    );
    if (response.status === 409) return 'not_ready';
    return data ?? null;
  }
}
