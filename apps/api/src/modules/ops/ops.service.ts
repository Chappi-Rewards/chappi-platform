import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import * as params from '../../../../../packages/config/params.js';
import { recordAudit } from '../../audit.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;
type StoreRow = {
  id: string;
  name: string;
  owner_user_id: string;
  city: 'abuja' | 'kaduna' | 'kano';
  area: string;
  landmark: string;
  plan: 'basic' | 'pro';
  status: 'onboarding' | 'active' | 'suspended' | 'closed';
  created_at: Date;
};
type Card = { id: string; name: string; phoneLast4: string; language: string | null; joinedOn: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// What each ops role can do, as the Settings screen shows it (the routes enforce it).
const ROLE_ACTIONS: Record<'ops_support' | 'ops_fraud' | 'ops_finance' | 'ops_admin', string[]> = {
  ops_support: ['view_merchants', 'view_shoppers', 'note_merchants', 'answer_support', 'complete_data_requests', 'review_catalogue'],
  ops_fraud: ['view_merchants', 'view_shoppers', 'note_merchants', 'hold_and_claw_back', 'decide_fraud_actions', 'suspend_merchants'],
  ops_finance: ['view_merchants', 'view_shoppers', 'note_merchants', 'decide_fraud_actions', 'approve_payout_runs'],
  ops_admin: [
    'view_merchants',
    'view_shoppers',
    'note_merchants',
    'answer_support',
    'complete_data_requests',
    'review_catalogue',
    'hold_and_claw_back',
    'decide_fraud_actions',
    'suspend_merchants',
    'approve_payout_runs',
  ],
};
// The membership role behind each ops role (identity/roles.ts).
const MEMBERSHIP: Record<keyof typeof ROLE_ACTIONS, string> = { ops_support: 'ops_support', ops_fraud: 'ops_risk', ops_finance: 'ops_finance', ops_admin: 'ops_admin' };

export interface OpsDependencies {
  pool: Pool;
  people: {
    card(db: Db, userId: string): Promise<Card | null>;
    userIdForPhone(db: Db, phone: string): Promise<string | null>;
    staffCounts(db: Db): Promise<Map<string, number>>;
    appUsesSince(db: Db, userId: string, since: Date): Promise<number>;
  };
  requests: {
    dataRequests(db: Db): Promise<{ items: unknown[] }>;
    completeDataRequest(client: PoolClient, requestId: string, note: string): Promise<unknown>;
  };
  stores: {
    forOps(db: Db, query: { q?: string; city?: string; offset: number; limit: number }): Promise<StoreRow[]>;
    opsStore(db: Db, storeId: string): Promise<StoreRow | null>;
    setStatus(client: PoolClient, storeId: string, status: 'active' | 'suspended', reason: string): Promise<void>;
  };
  money: { merchantFigures(db: Db, storeId: string, at: Date): Promise<{ monthSalesKobo: number; monthFeesKobo: number; monthFeeCapKobo: number }> };
  pointsOf: (db: Db, shopperId: string) => Promise<number>;
  creditOwed: (db: Db, storeId: string) => Promise<number>;
  openCases: (db: Db, storeId: string) => Promise<string[]>;
  now?: () => Date;
}

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

const note = (body: Record<string, unknown>): string => {
  const text = typeof body.note === 'string' ? body.note.trim() : '';
  if (text.length < 3 || text.length > 1000) throw failure(400, 'note_required', 'Write a note of at least 3 characters');
  return text;
};

// The Ops console's people screens: merchants (notes, suspension), shoppers, data requests,
// the audit log and the settings in force.
export class Ops {
  constructor(private readonly deps: OpsDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async merchant(db: Db, s: StoreRow) {
    const owner = await this.deps.people.card(db, s.owner_user_id);
    const uses = await this.deps.people.appUsesSince(db, s.owner_user_id, new Date(0));
    return {
      storeId: s.id,
      name: s.name,
      ownerName: owner?.name ?? '',
      phoneLast4: owner?.phoneLast4 ?? '0000',
      city: s.city,
      area: s.area,
      plan: s.plan,
      // The owner's phone is checked by the sign-in code; a bank identity check joins it later.
      identityStatus: uses > 0 ? ('verified' as const) : ('pending' as const),
      status: s.status === 'suspended' ? ('suspended' as const) : ('active' as const),
      joinedOn: new Date(s.created_at.getTime() + 3_600_000).toISOString().slice(0, 10),
      openCases: (await this.deps.openCases(db, s.id)).length,
    };
  }

  async merchants(db: Db, query: { q?: string; city?: string; cursor?: string; limit?: string }) {
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 30));
    const start = Math.max(0, Number(query.cursor) || 0);
    const rows = await this.deps.stores.forOps(db, { q: query.q, city: query.city, offset: start, limit: limit + 1 });
    const items = [];
    for (const s of rows.slice(0, limit)) items.push(await this.merchant(db, s));
    return { items, nextCursor: rows.length > limit ? String(start + limit) : null };
  }

  private async store(db: Db, storeId: string): Promise<StoreRow> {
    const s = UUID.test(storeId) ? await this.deps.stores.opsStore(db, storeId) : null;
    if (!s || s.status === 'closed') throw failure(404, 'not_found', 'No such merchant');
    return s;
  }

  private async profile(db: Db, s: StoreRow) {
    const money = await this.deps.money.merchantFigures(db, s.id, this.now());
    const notes = await db.query<{ text: string; author_name: string; created_at: Date }>(
      'SELECT text, author_name, created_at FROM ops.merchant_notes WHERE store_id = $1 ORDER BY created_at DESC',
      [s.id],
    );
    return {
      merchant: await this.merchant(db, s),
      landmark: s.landmark,
      monthSalesKobo: money.monthSalesKobo,
      monthFeesKobo: money.monthFeesKobo,
      monthFeeCapKobo: money.monthFeeCapKobo,
      creditOwedKobo: await this.deps.creditOwed(db, s.id),
      cases: await this.deps.openCases(db, s.id),
      notes: notes.rows.map((n) => ({ text: n.text, authorName: n.author_name, at: n.created_at.toISOString() })),
    };
  }

  async merchantProfile(db: Db, storeId: string) {
    return this.profile(db, await this.store(db, storeId));
  }

  async addNote(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>) {
    const s = await this.store(client, storeId);
    const text = note(body);
    const author = (await this.deps.people.card(client, caller.id))?.name || 'Chappi ops';
    const made = await client.query<{ id: string }>(
      'INSERT INTO ops.merchant_notes (store_id, author_id, author_name, text, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [s.id, caller.id, author, text, this.now()],
    );
    await publishEvent(client, { schema: 'ops', aggregateType: 'merchant', aggregateId: s.id, eventType: 'merchant.noted', payload: { storeId: s.id, noteId: made.rows[0].id } });
    await recordAudit(client, { actor: caller, action: 'merchant.note', entity: { schema: 'offers', table: 'stores', id: s.id }, reason: text });
    return this.profile(client, s);
  }

  async setStatus(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>) {
    const s = await this.store(client, storeId);
    if (body.status !== 'active' && body.status !== 'suspended') throw failure(400, 'invalid_status', 'Choose active or suspended');
    const text = note(body);
    if ((s.status === 'suspended') === (body.status === 'suspended')) throw failure(409, `already_${body.status}`, `The merchant is already ${body.status}`);
    await this.deps.stores.setStatus(client, s.id, body.status, text);
    await recordAudit(client, {
      actor: caller,
      action: body.status === 'suspended' ? 'merchant.suspend' : 'merchant.reinstate',
      entity: { schema: 'offers', table: 'stores', id: s.id },
      reason: text,
      before: { status: s.status },
      after: { status: body.status },
    });
    return this.profile(client, { ...s, status: body.status });
  }

  // Support looks a shopper up by the phone they give.
  async shoppers(db: Db, phone: unknown) {
    const normalised = typeof phone === 'string' ? phone.replace(/\s+/g, '').replace(/^0(\d{10})$/, '+234$1') : '';
    if (!/^\+234\d{10}$/.test(normalised)) throw failure(400, 'invalid_phone', 'Give the phone as +234 and 10 digits');
    const id = await this.deps.people.userIdForPhone(db, normalised);
    const card = id ? await this.deps.people.card(db, id) : null;
    if (!card) return { items: [] };
    return { items: [{ shopperId: card.id, name: card.name, phoneLast4: card.phoneLast4, points: await this.deps.pointsOf(db, card.id), language: card.language, joinedOn: card.joinedOn }] };
  }

  dataRequests(db: Db) {
    return this.deps.requests.dataRequests(db);
  }

  async completeDataRequest(client: PoolClient, caller: Caller, requestId: string, body: Record<string, unknown>) {
    if (!UUID.test(requestId)) throw failure(404, 'not_found', 'No such request');
    const text = note(body);
    const done = await this.deps.requests.completeDataRequest(client, requestId, text);
    await recordAudit(client, { actor: caller, action: 'data_request.complete', entity: { schema: 'identity', table: 'deletion_requests', id: requestId }, reason: text });
    return done;
  }

  async auditLog(db: Db, query: { cursor?: string; limit?: string }) {
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const start = Math.max(0, Number(query.cursor) || 0);
    const found = await db.query<{ at: Date; actor_user_id: string; action: string; entity_table: string; entity_id: string; reason: string | null }>(
      `SELECT at, actor_user_id, action, entity_table, entity_id, reason FROM audit.audit_log ORDER BY at DESC, id DESC OFFSET $1 LIMIT $2`,
      [start, limit + 1],
    );
    const names = new Map<string, string>();
    const items = [];
    for (const row of found.rows.slice(0, limit)) {
      if (!names.has(row.actor_user_id)) names.set(row.actor_user_id, (await this.deps.people.card(db, row.actor_user_id))?.name || 'Chappi ops');
      items.push({
        at: row.at.toISOString(),
        actorId: row.actor_user_id,
        actorName: names.get(row.actor_user_id)!,
        action: row.action,
        target: `${row.entity_table}:${row.entity_id}`,
        detail: row.reason ?? '',
      });
    }
    return { items, nextCursor: found.rows.length > limit ? String(start + limit) : null };
  }

  async settings(db: Db) {
    const counts = await this.deps.people.staffCounts(db);
    return {
      params: Object.entries(params).map(([name, value]) => ({ name, value: Array.isArray(value) ? [...value] : (value as string | number | boolean) })),
      roles: (Object.keys(ROLE_ACTIONS) as (keyof typeof ROLE_ACTIONS)[]).map((role) => ({
        role,
        people: counts.get(MEMBERSHIP[role]) ?? 0,
        canDo: ROLE_ACTIONS[role],
      })),
    };
  }
}
