import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { FRAUD_PAYMENT_EVIDENCE_DAYS } from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { Caller } from '../../gateway.js';

type Db = Pool | PoolClient;
type Action = 'hold' | 'release_hold' | 'clawback' | 'suspend';

export type CaseStatus =
  | 'open'
  | 'holding'
  | 'cleared'
  | 'clawed_back'
  | 'suspended';

export interface CaseDecision {
  action: Action;
  amountKobo: number | null;
  requestedBy: string;
  approvedBy: string | null;
  outcome: 'done' | 'pending' | 'rejected';
  note: string;
  at: string;
}

export interface FraudCase {
  id: string;
  storeId: string;
  storeName: string;
  city: string;
  openedAt: string;
  flags: { rule: string; detail: string; saleId: string; at: string }[];
  status: CaseStatus;
  heldKobo: number;
  clawedBackKobo: number;
  pending: CaseDecision | null;
  decisions: CaseDecision[];
  // The store's share of payment-confirmed sales, in basis points: evidence for the person
  // deciding, never a reason to relax a limit. Null when it has no checked sales in the window.
  paymentConfirmedShareBps: number | null;
  notes: { note: string; by: string; at: string }[];
}

export interface CasesDependencies {
  pool: Pool;
  // The store's name and city (Offers and stock), read on the caller's connection.
  stores: {
    store(db: Db, storeId: string): Promise<{ name: string; city: string }>;
  };
}

interface CaseRow {
  id: string;
  subject_id: string;
  status: 'open' | 'decided';
  decision: 'release' | 'claw_back' | 'suspend' | 'no_action' | null;
  opened_at: Date;
}

interface ActionRow {
  action: Action;
  amount_kobo: string | null;
  note: string;
  requested_by: string;
  requested_at: Date;
  outcome: 'pending' | 'done' | 'rejected';
  decided_by: string | null;
  decided_at: Date | null;
  decision_note: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DECIDED: Record<string, CaseStatus> = {
  release: 'cleared',
  claw_back: 'clawed_back',
  suspend: 'suspended',
  no_action: 'cleared',
};
const DECISION_OF: Record<
  Exclude<Action, 'hold'>,
  'release' | 'claw_back' | 'suspend'
> = {
  release_hold: 'release',
  clawback: 'claw_back',
  suspend: 'suspend',
};

function failure(
  status: number,
  error: string,
  message: string,
): HttpException {
  return new HttpException({ error, message }, status);
}

function noteOf(body: Record<string, unknown>): string | null {
  return typeof body.note === 'string' && body.note.trim().length >= 3
    ? body.note.trim()
    : null;
}

// Cases on flagged stores. A hold on the store's campaign bonuses takes one person; releasing
// it, clawing back or suspending the store takes a second person to approve. Each decision is
// published for the Ledger (holds and claw-backs) and the store's other services.
export class CasesService {
  constructor(private readonly deps: CasesDependencies) {}

  // A store's cases that are not closed.
  async openFor(db: Pool | PoolClient, storeId: string): Promise<string[]> {
    const found = await db.query<{ id: string }>(
      `SELECT id FROM risk.cases WHERE subject_type = 'store' AND subject_id = $1 AND status = 'open' ORDER BY opened_at`,
      [storeId],
    );
    return found.rows.map((r) => r.id);
  }

  // The share of a store's checked sales in the last 90 days that were flagged, in basis points.
  async flagRateBps(db: Pool | PoolClient, storeId: string, at: Date): Promise<number> {
    const found = await db.query<{ total: string; flagged: string }>(
      `SELECT count(DISTINCT sale_id) AS total, count(DISTINCT sale_id) FILTER (WHERE outcome = 'flagged') AS flagged
       FROM risk.sale_units WHERE store_id = $1 AND sold_at > $2::timestamptz - interval '90 days'`,
      [storeId, at],
    );
    const total = Number(found.rows[0].total);
    return total ? Math.floor((Number(found.rows[0].flagged) * 10_000) / total) : 0;
  }

  async list(status?: string): Promise<{ items: FraudCase[] }> {
    const rows = await this.deps.pool.query<CaseRow>(
      `SELECT id, subject_id, status, decision, opened_at FROM risk.cases WHERE subject_type = 'store'
       ORDER BY opened_at DESC, id DESC LIMIT 200`,
    );
    const items: FraudCase[] = [];
    for (const row of rows.rows) {
      const view = await this.view(this.deps.pool, row);
      if (!status || view.status === status) items.push(view);
    }
    return { items };
  }

  async get(caseId: string): Promise<FraudCase> {
    return this.view(
      this.deps.pool,
      await this.row(this.deps.pool, caseId, false),
    );
  }

  async addNote(
    client: PoolClient,
    caller: Caller,
    caseId: string,
    body: Record<string, unknown>,
  ): Promise<FraudCase> {
    const row = await this.row(client, caseId, true);
    const note = noteOf(body);
    if (!note)
      throw failure(
        400,
        'note_required',
        'Write a note of at least 3 characters',
      );
    await client.query(
      `INSERT INTO risk.case_evidence (case_id, kind, note, added_by) VALUES ($1, 'note', $2, $3)`,
      [row.id, note, caller.id],
    );
    return this.view(client, row);
  }

  async hold(
    client: PoolClient,
    caller: Caller,
    caseId: string,
    body: Record<string, unknown>,
  ): Promise<FraudCase> {
    const row = await this.row(client, caseId, true);
    const current = await this.view(client, row);
    if (current.status !== 'open')
      throw failure(
        409,
        `case_${current.status}`,
        `The case is ${current.status}`,
      );
    const note = noteOf(body);
    if (
      !Number.isSafeInteger(body.amountKobo) ||
      (body.amountKobo as number) < 1 ||
      !note
    ) {
      throw failure(400, 'invalid_hold', 'Give an amount in kobo and a note');
    }
    await client.query(
      `INSERT INTO risk.case_actions (case_id, action, amount_kobo, note, requested_by, outcome, decided_at)
       VALUES ($1, 'hold', $2, $3, $4, 'done', now())`,
      [row.id, body.amountKobo, note, caller.id],
    );
    await publishEvent(client, {
      schema: 'risk',
      aggregateType: 'case',
      aggregateId: row.id,
      eventType: 'case.hold_placed',
      payload: {
        caseId: row.id,
        storeId: row.subject_id,
        amountKobo: body.amountKobo,
      },
    });
    return this.view(client, row);
  }

  async request(
    client: PoolClient,
    caller: Caller,
    caseId: string,
    body: Record<string, unknown>,
  ): Promise<FraudCase> {
    const row = await this.row(client, caseId, true);
    const current = await this.view(client, row);
    const action = body.action;
    const note = noteOf(body);
    if (
      (action !== 'release_hold' &&
        action !== 'clawback' &&
        action !== 'suspend') ||
      !note
    ) {
      throw failure(
        400,
        'invalid_action',
        'Choose release, claw-back or suspend, and give a note',
      );
    }
    const allowed = action === 'suspend' ? ['open', 'holding'] : ['holding'];
    if (!allowed.includes(current.status)) {
      throw failure(
        409,
        `case_${current.status}`,
        action === 'suspend'
          ? 'The case is decided'
          : 'Only a held case can be released or clawed back',
      );
    }
    if (current.pending)
      throw failure(
        409,
        'action_pending',
        'An action already waits for approval',
      );
    let amount: number | null = null;
    if (action === 'clawback') {
      amount = body.amountKobo as number;
      if (
        !Number.isSafeInteger(amount) ||
        amount < 1 ||
        amount > current.heldKobo
      ) {
        throw failure(400, 'invalid_amount', 'Claw back no more than is held');
      }
    }
    await client.query(
      'INSERT INTO risk.case_actions (case_id, action, amount_kobo, note, requested_by) VALUES ($1, $2, $3, $4, $5)',
      [row.id, action, amount, note, caller.id],
    );
    return this.view(client, row);
  }

  async approve(
    client: PoolClient,
    caller: Caller,
    caseId: string,
  ): Promise<FraudCase> {
    const row = await this.row(client, caseId, true);
    const before = await this.view(client, row);
    const pending = before.pending;
    if (!pending)
      throw failure(409, 'nothing_pending', 'No action waits for approval');
    if (pending.requestedBy === caller.id)
      throw failure(403, 'same_person', 'A second person must approve');
    const action = pending.action as Exclude<Action, 'hold'>;
    await client.query(
      `UPDATE risk.case_actions SET outcome = 'done', decided_by = $2, decided_at = now()
       WHERE case_id = $1 AND outcome = 'pending'`,
      [row.id, caller.id],
    );
    const decision = DECISION_OF[action];
    await client.query(
      `UPDATE risk.cases SET status = 'decided', decision = $2, decided_by = $3, decided_at = now(), reason = $4 WHERE id = $1`,
      [row.id, decision, caller.id, pending.note],
    );
    const sales = await client.query<{ ref: string }>(
      `SELECT ref FROM risk.case_evidence WHERE case_id = $1 AND kind = 'flagged_sale' ORDER BY added_at, id`,
      [row.id],
    );
    await publishEvent(client, {
      schema: 'risk',
      aggregateType: 'case',
      aggregateId: row.id,
      eventType: 'case.decided',
      payload: {
        caseId: row.id,
        storeId: row.subject_id,
        decision,
        amountKobo: action === 'clawback' ? pending.amountKobo : null,
        heldKobo: before.heldKobo,
        saleIds: sales.rows.map((s) => s.ref),
        requestedBy: pending.requestedBy,
        approvedBy: caller.id,
      },
    });
    if (decision === 'suspend') {
      await publishEvent(client, {
        schema: 'risk',
        aggregateType: 'store',
        aggregateId: row.subject_id,
        eventType: 'store.suspended',
        payload: {
          storeId: row.subject_id,
          caseId: row.id,
          reason: pending.note,
        },
      });
    }
    return this.view(client, { ...row, status: 'decided', decision });
  }

  async reject(
    client: PoolClient,
    caller: Caller,
    caseId: string,
    body: Record<string, unknown>,
  ): Promise<FraudCase> {
    const row = await this.row(client, caseId, true);
    const pending = (await this.view(client, row)).pending;
    if (!pending)
      throw failure(409, 'nothing_pending', 'No action waits for approval');
    if (pending.requestedBy === caller.id)
      throw failure(403, 'same_person', 'A second person must decide');
    const note = noteOf(body);
    if (!note) throw failure(400, 'note_required', 'Say why');
    await client.query(
      `UPDATE risk.case_actions SET outcome = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3
       WHERE case_id = $1 AND outcome = 'pending'`,
      [row.id, caller.id, note],
    );
    return this.view(client, row);
  }

  private async row(db: Db, caseId: string, lock: boolean): Promise<CaseRow> {
    if (!UUID.test(caseId)) throw failure(404, 'not_found', 'No such case');
    const found = await db.query<CaseRow>(
      `SELECT id, subject_id, status, decision, opened_at FROM risk.cases
       WHERE id = $1 AND subject_type = 'store'${lock ? ' FOR UPDATE' : ''}`,
      [caseId],
    );
    if (!found.rows[0]) throw failure(404, 'not_found', 'No such case');
    return found.rows[0];
  }

  private async view(db: Db, row: CaseRow): Promise<FraudCase> {
    const store = await this.deps.stores.store(db, row.subject_id);
    const actions = await db.query<ActionRow>(
      `SELECT action, amount_kobo, note, requested_by, requested_at, outcome, decided_by, decided_at, decision_note
       FROM risk.case_actions WHERE case_id = $1 ORDER BY requested_at, id`,
      [row.id],
    );
    const evidence = await db.query<{
      kind: string;
      ref: string | null;
      note: string | null;
      added_by: string | null;
      added_at: Date;
    }>(
      'SELECT kind, ref, note, added_by, added_at FROM risk.case_evidence WHERE case_id = $1 ORDER BY added_at, id',
      [row.id],
    );
    const saleIds = evidence.rows
      .filter((e) => e.kind === 'flagged_sale')
      .map((e) => e.ref as string);
    const checks = await db.query<{
      sale_id: string;
      details: { rule: string; detail: string }[];
      checked_at: Date;
    }>(
      'SELECT sale_id, details, checked_at FROM risk.sale_checks WHERE sale_id = ANY($1::uuid[])',
      [saleIds],
    );
    const bySale = new Map(checks.rows.map((c) => [c.sale_id, c]));
    const share = await db.query<{ total: number; confirmed: number }>(
      `SELECT count(*)::int AS total, count(*) FILTER (WHERE payment_confirmed)::int AS confirmed
       FROM risk.sale_checks WHERE store_id = $1 AND checked_at > now() - make_interval(days => $2)`,
      [row.subject_id, FRAUD_PAYMENT_EVIDENCE_DAYS],
    );

    const toDecision = (a: ActionRow): CaseDecision => ({
      action: a.action,
      amountKobo: a.amount_kobo === null ? null : Number(a.amount_kobo),
      requestedBy: a.requested_by,
      approvedBy: a.decided_by,
      outcome: a.outcome,
      note: a.outcome === 'rejected' ? (a.decision_note ?? a.note) : a.note,
      at: (a.decided_at ?? a.requested_at).toISOString(),
    });
    const done = actions.rows.filter((a) => a.outcome === 'done');
    const pendingRow = actions.rows.find((a) => a.outcome === 'pending');
    const held = done
      .filter((a) => a.action === 'hold')
      .reduce((sum, a) => sum + Number(a.amount_kobo), 0);
    const clawedBack = done
      .filter((a) => a.action === 'clawback')
      .reduce((sum, a) => sum + Number(a.amount_kobo), 0);
    const status: CaseStatus =
      row.status === 'decided'
        ? DECIDED[row.decision as string]
        : held > 0
          ? 'holding'
          : 'open';
    const { total, confirmed } = share.rows[0];
    return {
      id: row.id,
      storeId: row.subject_id,
      storeName: store.name,
      city: store.city,
      openedAt: row.opened_at.toISOString(),
      flags: saleIds.flatMap((saleId) => {
        const check = bySale.get(saleId);
        return (check?.details ?? []).map((d) => ({
          rule: d.rule,
          detail: d.detail,
          saleId,
          at: check!.checked_at.toISOString(),
        }));
      }),
      status,
      heldKobo: row.status === 'decided' ? 0 : held,
      clawedBackKobo: clawedBack,
      pending: pendingRow ? toDecision(pendingRow) : null,
      decisions: actions.rows
        .filter((a) => a.outcome !== 'pending')
        .map(toDecision),
      paymentConfirmedShareBps: total
        ? Math.round((confirmed * 10_000) / total)
        : null,
      notes: evidence.rows
        .filter((e) => e.kind === 'note')
        .map((e) => ({
          note: e.note ?? '',
          by: e.added_by ?? '',
          at: e.added_at.toISOString(),
        })),
    };
  }
}
