import {
  MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER,
  PHONE_REWARDED_STORES_PER_DAY,
  PAYOUT_RUN_APPROVALS,
} from '../../../config/params.js';
import { lagosDate } from './fixtures.js';
import {
  error,
  ok,
  page,
  type Context,
  type Handler,
  type Reply,
  type S,
  type User,
} from './reply.js';

export type OpsRole = 'ops_support' | 'ops_fraud' | 'ops_finance' | 'ops_admin';
type Case = S['FraudCase'];

export const OPS_USERS: Record<OpsRole, S['Me']> = {
  ops_support: {
    id: 'u-amina',
    phone: '+2348030000011',
    name: 'Amina Yusuf',
    roles: ['ops_support'],
    language: null,
    storeIds: [],
  },
  ops_fraud: {
    id: 'u-bashir',
    phone: '+2348030000012',
    name: 'Bashir Lawal',
    roles: ['ops_fraud'],
    language: null,
    storeIds: [],
  },
  ops_finance: {
    id: 'u-halima',
    phone: '+2348030000013',
    name: 'Halima Garba',
    roles: ['ops_finance'],
    language: null,
    storeIds: [],
  },
  ops_admin: {
    id: 'u-kabiru',
    phone: '+2348030000014',
    name: 'Kabiru Danjuma',
    roles: ['ops_admin'],
    language: null,
    storeIds: [],
  },
};

export const isOps = (user: User): user is OpsRole => user in OPS_USERS;

export function sampleCases(now: Date): Case[] {
  return [
    {
      id: 'case-1',
      storeId: 'st-dala',
      storeName: 'Dala Mini Mart',
      city: 'kano',
      openedAt: new Date(now.getTime() - 86_400_000).toISOString(),
      flags: [
        {
          rule: 'product_weekly_sales_above_baseline',
          detail: `Sunrise Malt sold 5 times its 4-week baseline; the limit is ${MERCHANT_PRODUCT_WEEKLY_SALES_MULTIPLIER} times`,
        },
        {
          rule: 'phone_rewarded_at_too_many_stores',
          detail: `One phone number rewarded at 4 stores in a day; the limit is ${PHONE_REWARDED_STORES_PER_DAY}`,
        },
      ],
      status: 'open',
      heldKobo: 0,
      clawedBackKobo: 0,
      pending: null,
      decisions: [],
    },
  ];
}

export function samplePayoutRuns(now: Date): S['PayoutRun'][] {
  const forDate = lagosDate(new Date(now.getTime() - 86_400_000));
  return [
    {
      id: `run-${forDate}`,
      forDate,
      stores: 1284,
      totalKobo: 3_320_075_000,
      heldKobo: 0,
      status: 'awaiting_approval',
      approvals: [],
    },
  ];
}

export function allowed(ctx: Context, roles: OpsRole[]): Reply | null {
  return isOps(ctx.user) && roles.includes(ctx.user)
    ? null
    : error(403, 'forbidden', 'Your role cannot do this');
}

export function audit(
  ctx: Context,
  action: string,
  target: string,
  detail: string,
): void {
  const actor = ctx.state.opsUsers[ctx.user as OpsRole];
  ctx.state.audit.push({
    at: ctx.now.toISOString(),
    actorId: actor.id,
    actorName: actor.name,
    action,
    target,
    detail,
  });
}

const actorId = (ctx: Context) => ctx.state.opsUsers[ctx.user as OpsRole].id;
export const note = (ctx: Context) => {
  const text = (ctx.body as { note?: unknown } | null)?.note;
  return typeof text === 'string' && text.trim().length >= 3
    ? text.trim()
    : null;
};

function caseAction(
  ctx: Context,
  roles: OpsRole[],
  act: (c: Case) => Reply | null,
): Reply {
  const refused = allowed(ctx, roles);
  if (refused) return refused;
  const c = ctx.state.cases.find((x) => x.id === ctx.params.caseId);
  if (!c) return error(404, 'not_found', 'No such case');
  return act(c) ?? ok(c);
}

const ALL: OpsRole[] = ['ops_support', 'ops_fraud', 'ops_finance', 'ops_admin'];
const DECIDERS: OpsRole[] = ['ops_fraud', 'ops_finance', 'ops_admin'];

export const opsHandlers: Record<string, Handler> = {
  listFraudCases: (ctx) =>
    allowed(ctx, ALL) ??
    ok({
      items: ctx.state.cases.filter(
        (c) => !ctx.query.get('status') || c.status === ctx.query.get('status'),
      ),
    }),

  getFraudCase: (ctx) => caseAction(ctx, ALL, () => null),

  holdFraudCase: (ctx) =>
    caseAction(ctx, ['ops_fraud', 'ops_admin'], (c) => {
      if (c.status !== 'open')
        return error(409, `case_${c.status}`, `The case is ${c.status}`);
      const amount = (ctx.body as S['CaseHold'] | null)?.amountKobo;
      const why = note(ctx);
      if (!Number.isInteger(amount) || amount! < 1 || !why)
        return error(400, 'invalid_hold', 'Give an amount and a note');
      c.status = 'holding';
      c.heldKobo = amount!;
      c.decisions.push({
        action: 'hold',
        amountKobo: amount!,
        requestedBy: actorId(ctx),
        approvedBy: null,
        outcome: 'done',
        note: why,
        at: ctx.now.toISOString(),
      });
      audit(ctx, 'fraud.hold', c.id, `Held ${amount} kobo at ${c.storeName}`);
      return null;
    }),

  addFraudCaseNote: (ctx) =>
    caseAction(ctx, ['ops_fraud', 'ops_admin'], (c) => {
      const why = note(ctx);
      if (!why) return error(400, 'note_required', 'Write a note');
      c.notes = [
        ...(c.notes ?? []),
        { note: why, by: actorId(ctx), at: ctx.now.toISOString() },
      ];
      return null;
    }),

  requestFraudAction: (ctx) =>
    caseAction(ctx, ['ops_fraud', 'ops_admin'], (c) => {
      const asked = (ctx.body as S['CaseActionRequest'] | null)?.action;
      const allowed = asked === 'suspend' ? ['open', 'holding'] : ['holding'];
      if (!allowed.includes(c.status))
        return error(
          409,
          `case_${c.status}`,
          'Only a held case can be released or clawed back',
        );
      if (c.pending)
        return error(
          409,
          'action_pending',
          'An action already waits for approval',
        );
      const input = ctx.body as S['CaseActionRequest'] | null;
      const why = note(ctx);
      if (
        !why ||
        (input?.action !== 'release_hold' &&
          input?.action !== 'clawback' &&
          input?.action !== 'suspend')
      ) {
        return error(
          400,
          'invalid_action',
          'Choose release or claw-back and give a note',
        );
      }
      const amount = input.action === 'clawback' ? input.amountKobo : null;
      if (
        input.action === 'clawback' &&
        (!Number.isInteger(amount) || amount! < 1 || amount! > c.heldKobo)
      ) {
        return error(400, 'invalid_amount', 'Claw back no more than is held');
      }
      c.pending = {
        action: input.action,
        amountKobo: amount ?? null,
        requestedBy: actorId(ctx),
        approvedBy: null,
        outcome: 'pending',
        note: why,
        at: ctx.now.toISOString(),
      };
      audit(ctx, `fraud.request.${input.action}`, c.id, why);
      return null;
    }),

  approveFraudAction: (ctx) =>
    caseAction(ctx, DECIDERS, (c) => {
      const pending = c.pending;
      if (!pending)
        return error(409, 'nothing_pending', 'No action waits for approval');
      if (pending.requestedBy === actorId(ctx))
        return error(403, 'same_person', 'A second person must approve');
      if (pending.action === 'clawback') {
        c.clawedBackKobo = pending.amountKobo!;
        c.status = 'clawed_back';
      } else if (pending.action === 'suspend') {
        c.status = 'suspended';
      } else {
        c.status = 'cleared';
      }
      c.heldKobo = 0;
      c.decisions.push({
        ...pending,
        approvedBy: actorId(ctx),
        outcome: 'done',
        at: ctx.now.toISOString(),
      });
      c.pending = null;
      audit(
        ctx,
        `fraud.approve.${pending.action}`,
        c.id,
        `Approved the request by ${pending.requestedBy}`,
      );
      return null;
    }),

  rejectFraudAction: (ctx) =>
    caseAction(ctx, DECIDERS, (c) => {
      const pending = c.pending;
      if (!pending)
        return error(409, 'nothing_pending', 'No action waits for approval');
      if (pending.requestedBy === actorId(ctx))
        return error(403, 'same_person', 'A second person must decide');
      const why = note(ctx);
      if (!why) return error(400, 'note_required', 'Say why');
      c.decisions.push({
        ...pending,
        approvedBy: actorId(ctx),
        outcome: 'rejected',
        note: why,
        at: ctx.now.toISOString(),
      });
      c.pending = null;
      audit(ctx, `fraud.reject.${pending.action}`, c.id, why);
      return null;
    }),

  listPayoutRuns: (ctx) => {
    const refused = allowed(ctx, ['ops_finance', 'ops_admin']);
    if (refused) return refused;
    const held = ctx.state.cases
      .filter((c) => c.status === 'holding')
      .reduce((sum, c) => sum + c.heldKobo, 0);
    for (const run of ctx.state.payoutRuns)
      if (run.status === 'awaiting_approval') run.heldKobo = held;
    return ok({ items: [...ctx.state.payoutRuns].reverse() });
  },

  approvePayoutRun: (ctx) => {
    const refused = allowed(ctx, ['ops_finance', 'ops_admin']);
    if (refused) return refused;
    const run = ctx.state.payoutRuns.find((r) => r.id === ctx.params.runId);
    if (!run) return error(404, 'not_found', 'No such payout run');
    if (run.status !== 'awaiting_approval')
      return error(409, 'run_sent', 'This run has gone to the bank');
    if (run.approvals.includes(actorId(ctx)))
      return error(
        409,
        'already_approved',
        'A second, different approver is needed',
      );
    run.approvals.push(actorId(ctx));
    if (run.approvals.length >= PAYOUT_RUN_APPROVALS) run.status = 'sent';
    audit(
      ctx,
      'payout_run.approve',
      run.id,
      run.status === 'sent'
        ? 'Second approval; sent to the bank'
        : 'First approval',
    );
    return ok(run);
  },

  listAuditLog: (ctx) =>
    allowed(ctx, ['ops_admin']) ??
    ok(page([...ctx.state.audit].reverse(), ctx.query)),
};
