import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { recordAudit } from '../../audit.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';

type Db = Pool | PoolClient;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface SupportDependencies {
  pool: Pool;
  // The person's name, and the store a merchant or distributor caller acts for (Identity).
  nameOf: (caller: Caller) => Promise<string>;
  storeOf: (caller: Caller) => Promise<string | null>;
  // The store a ticket is about, and how its day is going (Offers and stock, Verification).
  stores: { store(db: Db, storeId: string): Promise<{ id: string; name: string; area: string }> };
  activity: (db: Db, storeId: string) => Promise<{ lastSaleAt: string | null; salesToday: number }>;
  now?: () => Date;
}

// The API's SupportTicket (packages/contracts).
export interface SupportTicket {
  id: string;
  subject: string;
  channel: 'app' | 'whatsapp' | 'phone' | 'portal';
  fromName: string;
  storeId: string | null;
  shopperId: string | null;
  status: 'open' | 'resolved';
  openedAt: string;
  waitingSince: string | null;
  messages: { from: 'customer' | 'support'; authorName: string; text: string; at: string }[];
  resolution: string | null;
}

interface TicketRow {
  id: string;
  subject: string;
  channel: SupportTicket['channel'];
  from_user_id: string;
  store_id: string | null;
  shopper_id: string | null;
  status: 'open' | 'resolved';
  opened_at: Date;
  waiting_since: Date | null;
  resolution: string | null;
}

const COLUMNS = 'id, subject, channel, from_user_id, store_id, shopper_id, status, opened_at, waiting_since, resolution';
const SUPPORT_ROLES = ['ops_support', 'ops_admin'];

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

function text(value: unknown, min: number, max: number, field: string): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw failure(400, `invalid_${field}`, `Give a ${field} of ${min} to ${max} characters`);
  }
  return value.trim();
}

// Support tickets (model: Support): a customer asks in the app or portal, Chappi support
// replies, and a person resolves the ticket with a note that goes in the audit log.
export class Support {
  private readonly now: () => Date;

  constructor(private readonly deps: SupportDependencies) {
    this.now = deps.now ?? (() => new Date());
  }

  async open(client: PoolClient, caller: Caller, body: Record<string, unknown>): Promise<SupportTicket> {
    const subject = text(body.subject, 3, 120, 'subject');
    const message = text(body.text, 3, 2000, 'text');
    const merchant = caller.storeId || caller.roles.some((r) => r.startsWith('merchant'));
    let storeId: string | null = null;
    if (typeof body.storeId === 'string') {
      storeId = body.storeId;
    } else if (merchant && !caller.roles.includes('shopper')) {
      storeId = await this.deps.storeOf(caller);
    } else if (caller.storeId) {
      storeId = caller.storeId;
    }
    if (storeId !== null && !UUID.test(storeId)) throw failure(400, 'invalid_store', 'No such store');
    const shopperId = storeId ? null : caller.id;
    const at = this.now();
    const made = await client.query<TicketRow>(
      `INSERT INTO support.tickets (subject, channel, from_user_id, store_id, shopper_id, opened_at, waiting_since)
       VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING ${COLUMNS}`,
      [subject, caller.roles.includes('distributor') ? 'portal' : 'app', caller.id, storeId, shopperId, at],
    );
    const ticket = made.rows[0];
    await this.add(client, ticket.id, 'customer', caller.id, await this.deps.nameOf(caller), message, at);
    await this.publish(client, ticket, 'ticket.opened');
    return this.view(client, ticket);
  }

  async mine(db: Db, caller: Caller): Promise<{ items: SupportTicket[] }> {
    const found = await db.query<TicketRow>(
      `SELECT ${COLUMNS} FROM support.tickets WHERE from_user_id = $1 ORDER BY opened_at DESC LIMIT 50`,
      [caller.id],
    );
    const items: SupportTicket[] = [];
    for (const row of found.rows) items.push(await this.view(db, row));
    return { items };
  }

  // The customer writes again, or support replies. A customer's message on a resolved ticket
  // opens it again.
  async reply(client: PoolClient, caller: Caller, ticketId: string, body: Record<string, unknown>): Promise<SupportTicket> {
    const message = text(body.text, 1, 2000, 'text');
    const row = await this.find(client, ticketId, true);
    const support = caller.roles.some((r) => SUPPORT_ROLES.includes(r));
    const asker = row.from_user_id === caller.id;
    if (!asker && !support) throw failure(404, 'not_found', 'No such ticket');
    const side = asker ? 'customer' : 'support';
    const at = this.now();
    await this.add(client, row.id, side, caller.id, await this.deps.nameOf(caller), message, at);
    const updated = await client.query<TicketRow>(
      side === 'customer'
        ? `UPDATE support.tickets SET status = 'open', resolution = NULL, resolved_by = NULL, resolved_at = NULL,
             waiting_since = coalesce(waiting_since, $2) WHERE id = $1 RETURNING ${COLUMNS}`
        : `UPDATE support.tickets SET waiting_since = NULL WHERE id = $1 RETURNING ${COLUMNS}`,
      side === 'customer' ? [row.id, at] : [row.id],
    );
    await this.publish(client, updated.rows[0], side === 'customer' ? 'ticket.customer_replied' : 'ticket.support_replied');
    return this.view(client, updated.rows[0]);
  }

  // Longest waiting first; answered tickets after them, newest first.
  async inbox(db: Db, status?: string): Promise<{ items: SupportTicket[] }> {
    const found = await db.query<TicketRow>(
      `SELECT ${COLUMNS} FROM support.tickets WHERE ($1::text IS NULL OR status = $1)
       ORDER BY (waiting_since IS NULL), waiting_since, opened_at DESC LIMIT 100`,
      [status === 'open' || status === 'resolved' ? status : null],
    );
    const items: SupportTicket[] = [];
    for (const row of found.rows) items.push(await this.view(db, row));
    return { items };
  }

  async detail(db: Db, ticketId: string): Promise<{
    ticket: SupportTicket;
    store: { id: string; name: string; area: string; lastSaleAt: string | null; salesToday: number } | null;
  }> {
    const row = await this.find(db, ticketId);
    let store = null;
    if (row.store_id) {
      const found = await this.deps.stores.store(db, row.store_id).catch(() => null);
      if (found) store = { id: found.id, name: found.name, area: found.area, ...(await this.deps.activity(db, found.id)) };
    }
    return { ticket: await this.view(db, row), store };
  }

  async resolve(client: PoolClient, caller: Caller, ticketId: string, body: Record<string, unknown>): Promise<SupportTicket> {
    const note = text(body.note, 3, 1000, 'note');
    const row = await this.find(client, ticketId, true);
    if (row.status === 'resolved') throw failure(409, 'already_resolved', 'The ticket is already resolved');
    const updated = await client.query<TicketRow>(
      `UPDATE support.tickets SET status = 'resolved', resolution = $2, resolved_by = $3, resolved_at = $4, waiting_since = NULL
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [row.id, note, caller.id, this.now()],
    );
    await recordAudit(client, {
      actor: caller,
      action: 'support.resolve',
      entity: { schema: 'support', table: 'tickets', id: row.id },
      reason: note,
      before: { status: row.status },
      after: { status: 'resolved' },
    });
    await this.publish(client, updated.rows[0], 'ticket.resolved');
    return this.view(client, updated.rows[0]);
  }

  private async find(db: Db, ticketId: string, lock = false): Promise<TicketRow> {
    if (!UUID.test(ticketId)) throw failure(404, 'not_found', 'No such ticket');
    const found = await db.query<TicketRow>(`SELECT ${COLUMNS} FROM support.tickets WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [
      ticketId,
    ]);
    if (!found.rows[0]) throw failure(404, 'not_found', 'No such ticket');
    return found.rows[0];
  }

  private async add(client: PoolClient, ticketId: string, side: 'customer' | 'support', userId: string, name: string, message: string, at: Date) {
    await client.query(
      `INSERT INTO support.messages (ticket_id, from_side, author_user_id, author_name, text, at) VALUES ($1, $2, $3, $4, $5, $6)`,
      [ticketId, side, userId, name || 'Chappi', message, at],
    );
  }

  private async publish(client: PoolClient, row: TicketRow, eventType: string): Promise<void> {
    await publishEvent(client, {
      schema: 'support',
      aggregateType: 'ticket',
      aggregateId: row.id,
      eventType,
      payload: { ticketId: row.id, storeId: row.store_id, shopperId: row.shopper_id, fromUserId: row.from_user_id, status: row.status },
    });
  }

  private async view(db: Db, row: TicketRow): Promise<SupportTicket> {
    const messages = await db.query<{ from_side: 'customer' | 'support'; author_name: string; text: string; at: Date }>(
      'SELECT from_side, author_name, text, at FROM support.messages WHERE ticket_id = $1 ORDER BY at, id',
      [row.id],
    );
    const first = messages.rows.find((m) => m.from_side === 'customer');
    return {
      id: row.id,
      subject: row.subject,
      channel: row.channel,
      fromName: first?.author_name ?? '',
      storeId: row.store_id,
      shopperId: row.shopper_id,
      status: row.status,
      openedAt: row.opened_at.toISOString(),
      waitingSince: row.waiting_since?.toISOString() ?? null,
      messages: messages.rows.map((m) => ({ from: m.from_side, authorName: m.author_name, text: m.text, at: m.at.toISOString() })),
      resolution: row.resolution,
    };
  }
}
