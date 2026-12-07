import {
  FOLLOW_UP_VISIT_DAYS,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../config/params.js';
import { agentView, summaryView, type Agent } from './field.js';
import { withAgent, without } from './fieldapp.js';
import { lagosDate, type Seed } from './fixtures.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

type Kit = S['KitCount'];
type FollowUp = Omit<S['FollowUp'], 'day' | 'nextVisitOn'> & {
  agentId: string;
};
type Audit = S['FieldAudit'] & { agentId: string };
const DAY_MS = 86_400_000;
const KINDS = ['qrStands', 'shelfStrips', 'doorStickers'] as (keyof Kit)[];

export interface FieldWork {
  supervisor: S['Me'];
  cityManager: S['Me'] & { city: S['City'] };
  followUps: FollowUp[];
  audits: Audit[];
  kitRequests: (S['KitRequest'] & { agentId: string })[];
}

const daysAgo = (now: Date, days: number) =>
  lagosDate(new Date(now.getTime() - days * DAY_MS));
const addDays = (date: string, days: number) =>
  lagosDate(new Date(Date.parse(`${date}T12:00:00+01:00`) + days * DAY_MS));
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

function member(
  id: string,
  name: string,
  phone: string,
  role: S['Role'],
): S['Me'] {
  return { id, phone, name, roles: [role], language: null, storeIds: [] };
}

export function sampleFieldWork(now: Date): FieldWork {
  const shop = (
    storeId: string,
    shopName: string,
    day: number,
    [appOpens, verifiedSales, salesThisWeek, productsAdded]: number[],
    firstSaleDay: number | null,
  ): FollowUp => ({
    storeId,
    agentId: 'fa-yusuf',
    shopName,
    onboardedOn: daysAgo(now, day),
    appOpens,
    verifiedSales,
    salesThisWeek,
    productsAdded,
    firstSaleOn:
      firstSaleDay === null ? null : daysAgo(now, day - firstSaleDay),
    visits: [],
  });
  const audit = (
    id: string,
    storeId: string,
    shopName: string,
    area: string,
    kind: S['FieldAudit']['kind'],
    campaignName: string | null,
    dueIn: number,
  ): Audit => ({
    id,
    agentId: 'fa-yusuf',
    storeId,
    shopName,
    area,
    kind,
    campaignName,
    dueOn: daysAgo(now, -dueIn),
    status: 'due',
    result: null,
  });
  return {
    supervisor: member(
      'u-halima-d',
      'Halima Danjuma',
      '+2348030000022',
      'field_supervisor',
    ),
    cityManager: {
      ...member('u-zainab', 'Zainab Umar', '+2348030000023', 'city_manager'),
      city: 'abuja',
    },
    followUps: [
      shop('st-bello', 'Bello Kiosk', 9, [2, 0, 0, 6], null),
      shop('st-garba', 'Garba Provisions', 5, [1, 0, 0, 12], null),
      shop('st-hassan', 'Hassan Stores', 3, [0, 0, 0, 0], null),
      {
        ...shop('st-karu-corner', 'Karu Corner Shop', 12, [9, 31, 14, 20], 2),
        visits: [{ on: daysAgo(now, 5), actions: ['showed_sale'] }],
      },
      shop('st-hadiza', 'Hadiza Provisions', 7, [6, 9, 6, 20], 3),
    ],
    audits: [
      audit(
        'au-halima',
        'st-halima',
        'Halima Stores',
        'Karu',
        'random',
        null,
        0,
      ),
      audit(
        'au-garki',
        'st-garki',
        'Garki Fresh Mart',
        'Nyanya',
        'fraud_request',
        null,
        1,
      ),
      audit(
        'au-kubwa',
        'st-kubwa-family',
        'Kubwa Family Shop',
        'Karu',
        'display_check',
        'Sunrise Malt',
        3,
      ),
    ],
    kitRequests: [],
  };
}

// The next follow-up day not yet covered by a visit on or after it; null once all are done.
function nextVisitOn(f: FollowUp): string | null {
  for (const day of FOLLOW_UP_VISIT_DAYS) {
    const due = addDays(f.onboardedOn, day);
    if (!f.visits.some((v) => v.on >= due)) return due;
  }
  return null;
}

function followUpView(f: FollowUp, today: string): S['FollowUp'] {
  return {
    ...without(f, 'agentId'),
    day: daysBetween(f.onboardedOn, today),
    nextVisitOn: nextVisitOn(f),
  };
}

// A shop the agent onboarded enters follow-up the day it goes live.
export function startFollowUp(
  state: Seed,
  agentId: string,
  storeId: string,
  shopName: string,
  on: string,
  productsAdded: number,
): void {
  state.field.app.work.followUps.push({
    storeId,
    agentId,
    shopName,
    onboardedOn: on,
    appOpens: 1,
    verifiedSales: 0,
    salesThisWeek: 0,
    productsAdded,
    firstSaleOn: null,
    visits: [],
  });
}

// Called when a sale is verified. A field-onboarded shop's first verified sale earns its agent
// the activation bonus.
export function noteVerifiedSale(
  state: Seed,
  storeId: string,
  on: string,
): void {
  const f = state.field.app.work.followUps.find((x) => x.storeId === storeId);
  if (!f) return;
  f.verifiedSales += 1;
  f.salesThisWeek += 1;
  if (f.firstSaleOn) return;
  f.firstSaleOn = on;
  const agent = state.field.agents.find((a) => a.id === f.agentId);
  if (agent) agent.activated += 1;
}

// Follow-ups and audits due by today, for the agent's day plan.
export function duePlan(
  state: Seed,
  agentId: string,
  today: string,
): S['PlanItem'][] {
  const work = state.field.app.work;
  const followUps = work.followUps
    .filter((f) => f.agentId === agentId && (nextVisitOn(f) ?? '9999') <= today)
    .map((f) => ({
      kind: 'follow_up' as const,
      id: f.storeId,
      name: f.shopName,
      detail: `Follow-up, day ${daysBetween(f.onboardedOn, today)}, ${f.firstSaleOn ? 'selling' : 'no sale yet'}`,
      plannedAt: null,
    }));
  const audits = work.audits
    .filter(
      (a) => a.agentId === agentId && a.status === 'due' && a.dueOn <= today,
    )
    .map((a) => ({
      kind: 'audit' as const,
      id: a.id,
      name: a.shopName,
      detail:
        a.kind === 'display_check'
          ? `${a.campaignName} display check`
          : a.kind === 'random'
            ? 'Random audit'
            : 'Requested by the fraud team',
      plannedAt: null,
    }));
  return [...followUps, ...audits];
}

function supervisorAgents(ctx: Context): Agent[] | null {
  if (ctx.user !== 'field_supervisor') return null;
  const name = ctx.state.field.app.work.supervisor.name;
  return ctx.state.field.agents.filter((a) => a.supervisorName === name);
}

const isBool = (v: unknown) => typeof v === 'boolean';

export const fieldWorkHandlers: Record<string, Handler> = {
  recordProspectOutcome: (ctx) =>
    withAgent(ctx, (agent) => {
      const p = ctx.state.field.app.prospects.find(
        (x) => x.id === ctx.params.prospectId && x.agentId === agent.id,
      );
      if (!p) return error(404, 'not_found', 'No such shop');
      if (p.status !== 'planned' && p.status !== 'owner_not_in')
        return error(409, `prospect_${p.status}`, 'This visit is closed');
      const { outcome, reason } = (ctx.body ?? {}) as Partial<
        S['ProspectOutcome']
      >;
      if (outcome === 'owner_not_in') p.status = 'owner_not_in';
      else if (outcome !== 'not_interested')
        return error(400, 'invalid_outcome', 'Say what happened');
      else if (
        !reason ||
        !['fees', 'no_smartphone', 'thinking', 'other'].includes(reason)
      )
        return error(
          400,
          'reason_required',
          'Say why the shop is not interested',
        );
      else {
        p.status = 'not_interested';
        p.reason = reason;
      }
      return ok(without(p, 'agentId'));
    }),

  getFieldKit: (ctx) =>
    withAgent(ctx, (agent) => {
      const hub = ctx.state.field.hubs.find((h) => h.id === agent.hubId)!;
      return ok({ bag: agent.bag, hubId: hub.id, hubName: hub.name });
    }),

  requestKit: (ctx) =>
    withAgent(ctx, (agent) => {
      const { item, quantity } = (ctx.body ?? {}) as Partial<
        S['NewKitRequest']
      >;
      if (
        !item ||
        !KINDS.includes(item) ||
        !Number.isInteger(quantity) ||
        quantity! < 1 ||
        quantity! > 500
      )
        return error(
          400,
          'invalid_request',
          'Pick a kit item and a quantity from 1 to 500',
        );
      const hub = ctx.state.field.hubs.find((h) => h.id === agent.hubId)!;
      const work = ctx.state.field.app.work;
      const asked = work.kitRequests
        .filter(
          (r) =>
            r.hubId === hub.id && r.item === item && r.status === 'requested',
        )
        .reduce((sum, r) => sum + r.quantity, 0);
      if (hub.stock[item] - asked < quantity!)
        return error(
          409,
          'hub_short',
          `${hub.name} does not hold this much; ask your field lead`,
        );
      const request = {
        id: `kr-${work.kitRequests.length + 1}`,
        agentId: agent.id,
        hubId: hub.id,
        hubName: hub.name,
        item,
        quantity: quantity!,
        status: 'requested' as const,
        requestedAt: ctx.now.toISOString(),
      };
      work.kitRequests.push(request);
      return ok(without(request, 'agentId'), 201);
    }),

  listFollowUps: (ctx) =>
    withAgent(ctx, (agent) => {
      const today = lagosDate(ctx.now);
      const window = FOLLOW_UP_VISIT_DAYS[FOLLOW_UP_VISIT_DAYS.length - 1];
      const mine = ctx.state.field.app.work.followUps
        .filter(
          (f) =>
            f.agentId === agent.id &&
            daysBetween(f.onboardedOn, today) <= window,
        )
        .map((f) => followUpView(f, today))
        .sort((a, b) => b.day - a.day);
      return ok({
        noSaleYet: mine.filter((f) => !f.firstSaleOn),
        selling: mine.filter((f) => f.firstSaleOn),
        bonusEarnedKobo: agent.activated * SHOP_ACTIVATION_BONUS_KOBO,
        bonusPendingKobo:
          (agent.onboarded - agent.activated) * SHOP_ACTIVATION_BONUS_KOBO,
      });
    }),

  recordFollowUpVisit: (ctx) =>
    withAgent(ctx, (agent) => {
      const f = ctx.state.field.app.work.followUps.find(
        (x) => x.storeId === ctx.params.storeId && x.agentId === agent.id,
      );
      if (!f) return error(404, 'not_found', 'No such shop in your follow-ups');
      const actions = (ctx.body as { actions?: unknown } | null)?.actions;
      const allowed = ['showed_sale', 'added_products', 'needs_support'];
      if (
        !Array.isArray(actions) ||
        actions.length === 0 ||
        new Set(actions).size !== actions.length ||
        !actions.every((a) => allowed.includes(a))
      )
        return error(400, 'invalid_visit', 'Say what happened at the visit');
      const today = lagosDate(ctx.now);
      if (f.visits.some((v) => v.on === today))
        return error(
          409,
          'visited_today',
          'This visit is already saved for today',
        );
      f.visits.push({ on: today, actions: actions as S['FollowUpAction'][] });
      if (actions.includes('needs_support')) {
        const at = ctx.now.toISOString();
        const tickets = ctx.state.tickets;
        tickets.push({
          id: `tk-${tickets.length + 1}`,
          askerId: ctx.state.field.app.user.id,
          subject: 'Field agent asks for help with a new shop',
          channel: 'phone',
          fromName: f.shopName,
          storeId: f.storeId,
          shopperId: null,
          status: 'open',
          openedAt: at,
          waitingSince: at,
          messages: [
            {
              from: 'customer',
              authorName: agent.name,
              text: `${agent.name} visited on day ${daysBetween(f.onboardedOn, today)} and the owner needs help from support.`,
              at,
            },
          ],
          resolution: null,
        });
      }
      return ok(followUpView(f, today));
    }),

  listFieldAudits: (ctx) =>
    withAgent(ctx, (agent) =>
      ok({
        items: ctx.state.field.app.work.audits
          .filter((a) => a.agentId === agent.id)
          .sort((a, b) => a.dueOn.localeCompare(b.dueOn))
          .map((a) => without(a, 'agentId')),
      }),
    ),

  submitFieldAudit: (ctx) =>
    withAgent(ctx, (agent) => {
      const a = ctx.state.field.app.work.audits.find(
        (x) => x.id === ctx.params.auditId && x.agentId === agent.id,
      );
      if (!a) return error(404, 'not_found', 'No such audit');
      if (a.status === 'done')
        return error(409, 'audit_done', 'This audit is already submitted');
      const b = (ctx.body ?? {}) as Partial<S['AuditSubmission']>;
      if (
        !isBool(b.open) ||
        !isBool(b.realTraffic) ||
        !isBool(b.stripsOnShelf) ||
        !Array.isArray(b.photoUrls) ||
        b.photoUrls.length < 1 ||
        b.photoUrls.length > 10 ||
        !b.photoUrls.every((u) => typeof u === 'string' && u.length > 0) ||
        typeof b.note !== 'string' ||
        b.note.length > 1000
      )
        return error(
          400,
          'invalid_audit',
          'Answer each check and add at least one photo',
        );
      a.status = 'done';
      a.result = {
        open: b.open!,
        realTraffic: b.realTraffic!,
        stripsOnShelf: b.stripsOnShelf!,
        photoUrls: b.photoUrls,
        note: b.note,
      };
      agent.auditsDone += 1;
      if (!b.realTraffic) {
        ctx.state.cases.push({
          id: `case-${ctx.state.cases.length + 1}`,
          storeId: a.storeId,
          storeName: a.shopName,
          city: agent.city,
          openedAt: ctx.now.toISOString(),
          flags: [
            {
              rule: 'field_audit',
              detail:
                `Field audit by ${agent.name}: today's Chappi sales did not match the traffic seen. ${b.note}`.trim(),
            },
          ],
          status: 'open',
          heldKobo: 0,
          clawedBackKobo: 0,
          pending: null,
          decisions: [],
        });
      }
      return ok(without(a, 'agentId'));
    }),

  getFieldTeam: (ctx) => {
    const agents = supervisorAgents(ctx);
    if (!agents)
      return error(403, 'forbidden', 'Only a field supervisor sees a team');
    return ok({
      supervisorName: ctx.state.field.app.work.supervisor.name,
      areas: [...new Set(agents.flatMap((a) => a.areas))],
      agents: agents.map(summaryView),
    });
  },

  getTeamAgent: (ctx) => {
    const agents = supervisorAgents(ctx);
    if (!agents)
      return error(403, 'forbidden', 'Only a field supervisor sees a team');
    const agent = agents.find((a) => a.id === ctx.params.agentId);
    return agent
      ? ok(agentView(agent))
      : error(404, 'not_found', 'Not one of your agents');
  },
};
