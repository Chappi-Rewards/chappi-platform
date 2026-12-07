import * as params from '../../../config/params.js';
import { lagosDate } from './fixtures.js';
import { allowed, audit, isOps, note, type OpsRole } from './ops.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

// The asker's user id stays in the mock; the contract shows only who they are.
export type Ticket = S['SupportTicket'] & { askerId: string };

const ANSWERERS: OpsRole[] = ['ops_support', 'ops_admin'];
const ALL: OpsRole[] = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin'];
const MINUTE_MS = 60_000;

// What each role can do, as the role checks in the mock enforce it. The console words each code.
export const ROLE_ACTIONS: Record<OpsRole, string[]> = {
  ops_support: [
    'view_merchants',
    'view_shoppers',
    'note_merchants',
    'answer_support',
    'complete_data_requests',
    'review_catalogue',
  ],
  ops_fraud: [
    'view_merchants',
    'view_shoppers',
    'note_merchants',
    'hold_and_claw_back',
    'decide_fraud_actions',
    'suspend_merchants',
  ],
  ops_finance: [
    'view_merchants',
    'view_shoppers',
    'note_merchants',
    'decide_fraud_actions',
    'approve_payout_runs',
  ],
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
    'assign_ride_alongs',
    'complete_launch_checklist',
    'read_audit_log',
  ],
};

export function sampleTickets(now: Date): Ticket[] {
  const ago = (minutes: number) =>
    new Date(now.getTime() - minutes * MINUTE_MS).toISOString();
  const ticket = (
    id: string,
    askerId: string,
    fromName: string,
    channel: S['SupportChannel'],
    subject: string,
    text: string,
    minutes: number,
    storeId: string | null,
    shopperId: string | null,
  ): Ticket => ({
    id,
    askerId,
    subject,
    channel,
    fromName,
    storeId,
    shopperId,
    status: 'open',
    openedAt: ago(minutes),
    waitingSince: ago(minutes),
    messages: [
      { from: 'customer', authorName: fromName, text, at: ago(minutes) },
    ],
    resolution: null,
  });
  return [
    ticket(
      'tk-1',
      'u-alhaji-musa',
      'Alhaji Musa Stores',
      'whatsapp',
      'Sale did not give points',
      'A sale this morning did not give my customer points.',
      4,
      'st-alhaji-musa',
      null,
    ),
    ticket(
      'tk-2',
      'u-aisha',
      'Aisha B.',
      'whatsapp',
      'Missing points after a sale',
      'I bought Sunrise Malt yesterday and my points did not come.',
      12,
      null,
      'u-aisha',
    ),
    ticket(
      'tk-3',
      'u-northern-star',
      'Northern Star Distribution',
      'portal',
      'Short delivery dispute',
      'The store says one carton was missing. Our driver delivered all of it.',
      60,
      null,
      null,
    ),
  ];
}

function view(ticket: Ticket): S['SupportTicket'] {
  const out: Partial<Ticket> = { ...ticket };
  delete out.askerId;
  return out as S['SupportTicket'];
}

// Who is asking, for the people who can open a ticket from the apps or the portal.
function asker(ctx: Context): { id: string; name: string } | null {
  const { state, user } = ctx;
  if (user === 'merchant') {
    const storeId = (ctx.body as { storeId?: string } | null)?.storeId;
    const store = state.stores.find(
      (s) => s.id === (storeId ?? state.me.storeIds[0]),
    );
    return store && state.me.storeIds.includes(store.id)
      ? { id: state.me.id, name: store.name }
      : null;
  }
  if (user === 'shopper')
    return {
      id: state.shopper.id,
      name: `${state.shopper.name.split(' ')[0]} ${state.shopper.name.split(' ')[1]?.[0] ?? ''}.`,
    };
  if (user === 'distributor') {
    const supplier = state.suppliers.find(
      (s) => s.id === state.distributor.supplierId,
    );
    return { id: state.distributor.id, name: supplier!.name };
  }
  return null;
}

const myId = (ctx: Context) =>
  ctx.user === 'merchant'
    ? ctx.state.me.id
    : ctx.user === 'shopper'
      ? ctx.state.shopper.id
      : ctx.user === 'distributor'
        ? ctx.state.distributor.id
        : null;

function waitingOrder(a: Ticket, b: Ticket): number {
  if (a.waitingSince && b.waitingSince)
    return a.waitingSince.localeCompare(b.waitingSince);
  if (a.waitingSince || b.waitingSince) return a.waitingSince ? -1 : 1;
  return a.openedAt.localeCompare(b.openedAt);
}

function storeContext(
  ctx: Context,
  storeId: string | null,
): S['SupportTicketDetail']['store'] {
  const store = ctx.state.stores.find((s) => s.id === storeId);
  if (!store) return null;
  const sales = ctx.state.sales.filter((s) => s.storeId === store.id);
  const today = lagosDate(ctx.now);
  const last =
    sales
      .map((s) => s.recordedAt)
      .sort()
      .at(-1) ?? null;
  return {
    id: store.id,
    name: store.name,
    area: store.area,
    lastSaleAt: last,
    salesToday: sales.filter((s) => lagosDate(new Date(s.recordedAt)) === today)
      .length,
  };
}

const text = (body: unknown, field: string, min: number, max: number) => {
  const value = (body as Record<string, unknown> | null)?.[field];
  return typeof value === 'string' &&
    value.trim().length >= min &&
    value.trim().length <= max
    ? value.trim()
    : null;
};

export const supportHandlers: Record<string, Handler> = {
  openSupportTicket: (ctx) => {
    const who = asker(ctx);
    if (!who)
      return error(
        403,
        'forbidden',
        'Only a merchant, shopper or distributor opens a ticket here',
      );
    const subject = text(ctx.body, 'subject', 3, 120);
    const message = text(ctx.body, 'text', 3, 2000);
    if (!subject || !message)
      return error(400, 'invalid_ticket', 'Give a subject and a message');
    const at = ctx.now.toISOString();
    const ticket: Ticket = {
      id: `tk-${ctx.state.tickets.length + 1}`,
      askerId: who.id,
      subject,
      channel: ctx.user === 'distributor' ? 'portal' : 'app',
      fromName: who.name,
      storeId:
        ctx.user === 'merchant'
          ? ((ctx.body as { storeId?: string }).storeId ??
            ctx.state.me.storeIds[0])
          : null,
      shopperId: ctx.user === 'shopper' ? who.id : null,
      status: 'open',
      openedAt: at,
      waitingSince: at,
      messages: [{ from: 'customer', authorName: who.name, text: message, at }],
      resolution: null,
    };
    ctx.state.tickets.push(ticket);
    return ok(view(ticket), 201);
  },

  listMySupportTickets: (ctx) => {
    const id = myId(ctx);
    if (!id) return error(403, 'forbidden', 'Ops use the support inbox');
    return ok({
      items: ctx.state.tickets
        .filter((t) => t.askerId === id)
        .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
        .map(view),
    });
  },

  replyToSupportTicket: (ctx) => {
    const ticket = ctx.state.tickets.find((t) => t.id === ctx.params.ticketId);
    const fromSupport = isOps(ctx.user);
    if (fromSupport) {
      const refused = allowed(ctx, ANSWERERS);
      if (refused) return refused;
    }
    if (!ticket || (!fromSupport && ticket.askerId !== myId(ctx)))
      return error(404, 'not_found', 'No such ticket');
    const message = text(ctx.body, 'text', 1, 2000);
    if (!message) return error(400, 'invalid_message', 'Write a message');
    const at = ctx.now.toISOString();
    if (fromSupport) {
      if (ticket.status === 'resolved')
        return error(409, 'ticket_resolved', 'This ticket is resolved');
      const name = ctx.state.opsUsers[ctx.user as OpsRole].name;
      ticket.messages.push({
        from: 'support',
        authorName: name,
        text: message,
        at,
      });
      ticket.waitingSince = null;
    } else {
      // A customer writing on a resolved ticket opens it again, as on WhatsApp.
      ticket.messages.push({
        from: 'customer',
        authorName: ticket.fromName,
        text: message,
        at,
      });
      ticket.status = 'open';
      ticket.resolution = null;
      ticket.waitingSince ??= at;
    }
    return ok(view(ticket));
  },

  listSupportInbox: (ctx) => {
    const refused = allowed(ctx, ANSWERERS);
    if (refused) return refused;
    const status = ctx.query.get('status') ?? 'open';
    const items = ctx.state.tickets.filter((t) => t.status === status);
    items.sort(
      status === 'open'
        ? waitingOrder
        : (a, b) => b.openedAt.localeCompare(a.openedAt),
    );
    return ok({ items: items.map(view) });
  },

  getSupportTicket: (ctx) => {
    const refused = allowed(ctx, ANSWERERS);
    if (refused) return refused;
    const ticket = ctx.state.tickets.find((t) => t.id === ctx.params.ticketId);
    if (!ticket) return error(404, 'not_found', 'No such ticket');
    return ok({
      ticket: view(ticket),
      store: storeContext(ctx, ticket.storeId),
    });
  },

  resolveSupportTicket: (ctx) => {
    const refused = allowed(ctx, ANSWERERS);
    if (refused) return refused;
    const ticket = ctx.state.tickets.find((t) => t.id === ctx.params.ticketId);
    if (!ticket) return error(404, 'not_found', 'No such ticket');
    if (ticket.status === 'resolved')
      return error(409, 'ticket_resolved', 'This ticket is resolved');
    const why = note(ctx);
    if (!why) return error(400, 'note_required', 'Say how it was resolved');
    ticket.status = 'resolved';
    ticket.resolution = why;
    ticket.waitingSince = null;
    audit(ctx, 'support.resolve', ticket.id, why);
    return ok(view(ticket));
  },

  getOpsSettings: (ctx) => {
    const refused = allowed(ctx, ALL);
    if (refused) return refused;
    const roles = (Object.keys(ROLE_ACTIONS) as OpsRole[]).map((role) => ({
      role,
      people: Object.values(ctx.state.opsUsers).filter((u) =>
        u.roles.includes(role),
      ).length,
      canDo: ROLE_ACTIONS[role],
    }));
    return ok({
      params: Object.entries(params).map(([name, value]) => ({
        name,
        value: Array.isArray(value) ? [...value] : value,
      })),
      roles,
    });
  },
};
