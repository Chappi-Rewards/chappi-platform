import {
  MERCHANT_POINTS_DEFAULT_BPS,
  PHOTO_MAX_BYTES,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../config/params.js';
import type { Agent } from './field.js';
import { lagosDate } from './fixtures.js';
import {
  duePlan,
  sampleFieldWork,
  startFollowUp,
  type FieldWork,
} from './fieldwork.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

type Onboarding = S['Onboarding'] & { ownerPhone: string; agentId: string };
type Prospect = S['Prospect'] & { agentId: string };
type Kit = S['KitCount'];

export interface FieldApp {
  user: S['Me'];
  work: FieldWork;
  agentId: string;
  prospects: Prospect[];
  onboardings: Onboarding[];
}

// The agent signed in on the sample phone is Yusuf Adamu, who works Nyanya and Karu.
export function sampleFieldApp(now: Date): FieldApp {
  const at = (hour: number) =>
    new Date(
      `${lagosDate(now)}T${String(hour).padStart(2, '0')}:00:00+01:00`,
    ).toISOString();
  const prospect = (
    id: string,
    shopName: string,
    area: string,
    landmark: string,
    hour: number,
    ownerName: string,
    phoneLast4: string,
    referredBy: string | null,
  ): Prospect => ({
    id,
    agentId: 'fa-yusuf',
    shopName,
    area,
    landmark,
    plannedAt: at(hour),
    ownerName,
    phoneLast4,
    source: referredBy ? 'rep_referral' : 'field',
    referredBy,
    status: 'planned',
    reason: null,
  });
  return {
    user: {
      id: 'u-yusuf',
      phone: '+2348030000021',
      name: 'Yusuf Adamu',
      roles: ['field_agent'],
      language: null,
      storeIds: [],
    },
    work: sampleFieldWork(now),
    agentId: 'fa-yusuf',
    prospects: [
      prospect(
        'pr-mararaba',
        'Mararaba Mini Mart',
        'Karu',
        'Near Mararaba junction',
        11,
        'Malam Ibrahim',
        '1180',
        'Hauwa Bello, Northern Star Distribution',
      ),
      prospect(
        'pr-sule',
        'Sule & Sons',
        'Nyanya',
        'Behind Nyanya motor park',
        14,
        'Sule Abubakar',
        '2276',
        null,
      ),
    ],
    onboardings: [],
  };
}

function agentOf(ctx: Context): Agent | null {
  if (ctx.user !== 'field_agent') return null;
  return (
    ctx.state.field.agents.find((a) => a.id === ctx.state.field.app.agentId) ??
    null
  );
}

export function withAgent(
  ctx: Context,
  act: (agent: Agent) => ReturnType<Handler>,
) {
  const agent = agentOf(ctx);
  return agent
    ? act(agent)
    : error(403, 'forbidden', 'Only a field agent uses this');
}

// Fields the mock keeps for itself never leave it.
export function without<T extends object>(record: T, ...keys: string[]): T {
  const out = { ...record } as Record<string, unknown>;
  for (const key of keys) delete out[key];
  return out as T;
}
const view = (o: Onboarding): S['Onboarding'] =>
  without(o, 'ownerPhone', 'agentId');
const prospectView = (p: Prospect): S['Prospect'] => without(p, 'agentId');

function onboardingOf(ctx: Context, agent: Agent): Onboarding | null {
  return (
    ctx.state.field.app.onboardings.find(
      (o) => o.id === ctx.params.onboardingId && o.agentId === agent.id,
    ) ?? null
  );
}

// What the kit step takes out of the agent's bag.
const kitUsed = (kit: S['OnboardingKit']): Kit => ({
  qrStands: kit.qrStand ? 1 : 0,
  shelfStrips: kit.shelfStrips,
  doorStickers: kit.doorSticker ? 1 : 0,
});
const KINDS = ['qrStands', 'shelfStrips', 'doorStickers'] as (keyof Kit)[];
const fits = (bag: Kit, used: Kit) => KINDS.every((k) => bag[k] >= used[k]);

const isText = (v: unknown, min: number, max: number) =>
  typeof v === 'string' && v.trim().length >= min && v.trim().length <= max;

const FIELD_ROLES = new Set([
  'field_agent',
  'field_supervisor',
  'city_manager',
]);

// Bytes a base64 string decodes to.
function decodedBytes(data: string): number {
  const padding = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

export const fieldAppHandlers: Record<string, Handler> = {
  // The mock keeps no image: it checks the photo is a JPEG within the size limit and names it.
  uploadPhoto: (ctx) => {
    if (!FIELD_ROLES.has(ctx.user))
      return error(403, 'forbidden', 'Only the field team uploads photos');
    const input = (ctx.body ?? {}) as Partial<S['NewPhoto']>;
    const data = input.dataBase64 ?? '';
    if (
      input.contentType !== 'image/jpeg' ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) ||
      data.length % 4 !== 0 ||
      !data.startsWith('/9j/')
    )
      return error(400, 'invalid_photo', 'Send a JPEG, base64 encoded');
    const bytes = decodedBytes(data);
    if (bytes > PHOTO_MAX_BYTES)
      return error(400, 'photo_too_large', 'Compress the photo first');
    return ok(
      {
        url: `https://photos.mock.chappi/${bytes}-${data.slice(4, 12).replace(/[+/]/g, '_')}.jpg`,
        bytes,
      },
      201,
    );
  },

  getFieldToday: (ctx) =>
    withAgent(ctx, (agent) => {
      const today = lagosDate(ctx.now);
      const app = ctx.state.field.app;
      return ok({
        agentId: agent.id,
        areas: agent.areas,
        onboardedToday: app.onboardings.filter(
          (o) =>
            o.agentId === agent.id &&
            o.finishedAt &&
            lagosDate(new Date(o.finishedAt)) === today,
        ).length,
        onboardedThisMonth: agent.onboarded,
        monthlyTarget: agent.monthlyTarget,
        bonusEarnedKobo: agent.activated * SHOP_ACTIVATION_BONUS_KOBO,
        bonusPendingKobo:
          (agent.onboarded - agent.activated) * SHOP_ACTIVATION_BONUS_KOBO,
        plan: app.prospects
          .filter(
            (p) =>
              p.agentId === agent.id &&
              (p.status === 'planned' || p.status === 'owner_not_in'),
          )
          .sort((a, b) => (a.plannedAt ?? '').localeCompare(b.plannedAt ?? ''))
          .map((p) => ({
            kind: 'new_shop',
            id: p.id,
            name: p.shopName,
            detail: `${p.area}, ${p.landmark}`,
            plannedAt: p.plannedAt,
          }))
          .concat(duePlan(ctx.state, agent.id, today)),
      });
    }),

  getProspect: (ctx) =>
    withAgent(ctx, (agent) => {
      const p = ctx.state.field.app.prospects.find(
        (x) => x.id === ctx.params.prospectId && x.agentId === agent.id,
      );
      return p ? ok(prospectView(p)) : error(404, 'not_found', 'No such shop');
    }),

  startOnboarding: (ctx) =>
    withAgent(ctx, (agent) => {
      const body = (ctx.body ?? {}) as Partial<S['NewOnboarding']>;
      const app = ctx.state.field.app;
      const again = app.onboardings.find(
        (o) =>
          o.agentId === agent.id && o.id === `ob-${body.clientOnboardingId}`,
      );
      // An onboarding sent again after the phone was offline is the same onboarding.
      if (again) return ok(view(again), 201);
      if (
        !isText(body.clientOnboardingId, 8, 64) ||
        !isText(body.shopName, 2, 80) ||
        !isText(body.ownerName, 2, 80) ||
        typeof body.ownerPhone !== 'string' ||
        !/^\+234[0-9]{10}$/.test(body.ownerPhone) ||
        !['provisions', 'kiosk', 'market_stall', 'pharmacy'].includes(
          body.shopType ?? '',
        )
      )
        return error(
          400,
          'invalid_onboarding',
          'Give the shop name, owner, phone and shop type',
        );
      const prospect = body.prospectId
        ? app.prospects.find(
            (p) => p.id === body.prospectId && p.agentId === agent.id,
          )
        : undefined;
      if (body.prospectId && !prospect)
        return error(404, 'not_found', 'No such shop');
      if (
        ctx.state.me.phone === body.ownerPhone ||
        app.onboardings.some((o) => o.ownerPhone === body.ownerPhone)
      )
        return error(
          409,
          'phone_in_use',
          'This owner already has a Chappi shop or onboarding',
        );
      const onboarding: Onboarding = {
        id: `ob-${body.clientOnboardingId}`,
        agentId: agent.id,
        ownerPhone: body.ownerPhone,
        prospectId: prospect?.id ?? null,
        shopName: body.shopName!.trim(),
        ownerName: body.ownerName!.trim(),
        phoneLast4: body.ownerPhone.slice(-4),
        shopType: body.shopType!,
        city: agent.city,
        area: prospect?.area ?? agent.areas[0],
        // The mock plays the owner: their app is set up at once, and a number ending 0000 fails
        // the bank's identity check, so the app can show it.
        ownerSetup: {
          appInstalled: true,
          identity: body.ownerPhone.endsWith('0000') ? 'failed' : 'checked',
          payoutAccount: !body.ownerPhone.endsWith('0000'),
        },
        location: null,
        kit: null,
        testSale: { status: 'waiting', amountKobo: null },
        storeId: null,
        startedAt: ctx.now.toISOString(),
        finishedAt: null,
      };
      app.onboardings.push(onboarding);
      if (prospect) prospect.status = 'onboarding';
      return ok(view(onboarding), 201);
    }),

  getOnboarding: (ctx) =>
    withAgent(ctx, (agent) => {
      const o = onboardingOf(ctx, agent);
      return o ? ok(view(o)) : error(404, 'not_found', 'No such onboarding');
    }),

  setOnboardingLocation: (ctx) =>
    withAgent(ctx, (agent) => {
      const o = onboardingOf(ctx, agent);
      if (!o) return error(404, 'not_found', 'No such onboarding');
      if (o.finishedAt)
        return error(409, 'onboarding_done', 'The shop is already live');
      const b = (ctx.body ?? {}) as Partial<S['OnboardingLocation']>;
      if (
        !isText(b.photoUrl, 1, 500) ||
        typeof b.lat !== 'number' ||
        b.lat < 4 ||
        b.lat > 14 ||
        typeof b.lng !== 'number' ||
        b.lng < 2 ||
        b.lng > 15 ||
        !Number.isInteger(b.accuracyMetres) ||
        b.accuracyMetres! < 0 ||
        !isText(b.landmark, 3, 120)
      )
        return error(
          400,
          'invalid_location',
          'Add a shop photo, a location in Nigeria and a landmark',
        );
      o.location = {
        photoUrl: b.photoUrl!,
        lat: b.lat,
        lng: b.lng,
        accuracyMetres: b.accuracyMetres!,
        landmark: b.landmark!.trim(),
      };
      return ok(view(o));
    }),

  setOnboardingKit: (ctx) =>
    withAgent(ctx, (agent) => {
      const o = onboardingOf(ctx, agent);
      if (!o) return error(404, 'not_found', 'No such onboarding');
      if (o.finishedAt)
        return error(409, 'onboarding_done', 'The shop is already live');
      const b = (ctx.body ?? {}) as Partial<S['OnboardingKit']>;
      if (
        typeof b.qrStand !== 'boolean' ||
        typeof b.doorSticker !== 'boolean' ||
        !Number.isInteger(b.shelfStrips) ||
        b.shelfStrips! < 0 ||
        !Number.isInteger(b.productsAdded) ||
        b.productsAdded! < 0
      )
        return error(
          400,
          'invalid_kit',
          'Say which kit was placed and how many products were added',
        );
      const kit = b as S['OnboardingKit'];
      if (!fits(agent.bag, kitUsed(kit)))
        return error(
          409,
          'kit_short',
          'Your bag does not hold this much kit; request more from the hub',
        );
      o.kit = {
        qrStand: kit.qrStand,
        shelfStrips: kit.shelfStrips,
        doorSticker: kit.doorSticker,
        productsAdded: kit.productsAdded,
      };
      // The mock plays the agent's own test purchase at the new shop.
      o.testSale = { status: 'received', amountKobo: 45000 };
      return ok(view(o));
    }),

  finishOnboarding: (ctx) =>
    withAgent(ctx, (agent) => {
      const o = onboardingOf(ctx, agent);
      if (!o) return error(404, 'not_found', 'No such onboarding');
      if (o.finishedAt)
        return error(409, 'onboarding_done', 'The shop is already live');
      const missing =
        o.ownerSetup.identity !== 'checked' || !o.ownerSetup.payoutAccount
          ? 'owner_setup'
          : !o.location
            ? 'location'
            : !o.kit
              ? 'kit'
              : o.testSale.status !== 'received'
                ? 'test_sale'
                : null;
      if (missing)
        return error(
          409,
          `${missing}_missing`,
          `Finish the ${missing.replace('_', ' ')} step first`,
        );
      const used = kitUsed(o.kit!);
      if (!fits(agent.bag, used))
        return error(
          409,
          'kit_short',
          'Your bag does not hold this much kit; request more from the hub',
        );
      for (const k of KINDS) agent.bag[k] -= used[k];
      const storeId = `st-${o.id.slice(3)}`;
      ctx.state.stores.push({
        id: storeId,
        name: o.shopName,
        type: 'independent',
        city: o.city,
        area: o.area,
        landmark: o.location!.landmark,
        location: { lat: o.location!.lat, lng: o.location!.lng },
        pointsRateBps: MERCHANT_POINTS_DEFAULT_BPS,
        plan: 'basic',
      });
      ctx.state.storeProfiles[storeId] = {
        ownerName: o.ownerName,
        phoneLast4: o.phoneLast4,
        identityStatus: 'verified',
        status: 'active',
        joinedOn: lagosDate(ctx.now),
        notes: [],
      };
      o.storeId = storeId;
      o.finishedAt = ctx.now.toISOString();
      agent.onboarded += 1;
      startFollowUp(
        ctx.state,
        agent.id,
        storeId,
        o.shopName,
        lagosDate(ctx.now),
        o.kit!.productsAdded,
      );
      const prospect = ctx.state.field.app.prospects.find(
        (p) => p.id === o.prospectId,
      );
      if (prospect) prospect.status = 'onboarded';
      return ok(view(o));
    }),
};
