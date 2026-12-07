import {
  CITY_LAUNCH_MIN_DISTRIBUTORS,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../config/params.js';
import { lagosDate } from './fixtures.js';
import { sampleFieldApp, type FieldApp } from './fieldapp.js';
import { allowed, audit, type OpsRole } from './ops.js';
import { error, ok, type Context, type Handler, type S } from './reply.js';

type City = S['City'];
type Kit = S['KitCount'];
type ItemId = S['ChecklistItemId'];

// One field agent's month so far. Sample values; the field agent app (U00-4p) will write them.
export interface Agent {
  id: string;
  name: string;
  city: City;
  areas: string[];
  supervisorName: string;
  monthlyTarget: number;
  visitsThisMonth: number;
  visitsToday: number;
  onboarded: number;
  activated: number;
  auditsDone: number;
  auditsDue: number;
  rideAlong: S['FieldAgent']['rideAlong'];
  bag: Kit;
  hubId: string;
}

interface CityState {
  city: City;
  launchMonth: string;
  status: S['CityLaunch']['status'];
  distributorsSigned: number;
  teamStatus: S['CityLaunch']['teamStatus'];
  checklist: S['CityChecklist']['items'];
}

export interface FieldState {
  app: FieldApp;
  agents: Agent[];
  hubs: S['FieldHub'][];
  cities: CityState[];
}

const ITEMS: ItemId[] = [
  'city_manager_hired',
  'hub_signed',
  'distributors_signed',
  'field_team_trained',
  'kit_printed',
  'language_packs_checked',
  'launch_campaign_lined_up',
  'support_hours_cover_city',
  'intercity_security_protocol',
  'launch_budget_released',
];
const VIEWERS: OpsRole[] = [
  'ops_support',
  'ops_fraud',
  'ops_finance',
  'ops_admin',
];
const FIELD_LEADS: OpsRole[] = ['ops_admin'];

function agent(
  id: string,
  name: string,
  areas: string[],
  [onboarded, activated, auditsDone, visitsThisMonth, visitsToday]: number[],
): Agent {
  return {
    id,
    name,
    city: 'abuja',
    areas,
    supervisorName: 'Halima Danjuma',
    monthlyTarget: 40,
    visitsThisMonth,
    visitsToday,
    onboarded,
    activated,
    auditsDone,
    auditsDue: 8,
    rideAlong: null,
    bag: { qrStands: 0, shelfStrips: 0, doorStickers: 0 },
    hubId: areas[0] === 'Kubwa' ? 'hub-kubwa' : 'hub-nyanya',
  };
}

function hub(
  id: string,
  name: string,
  city: City,
  [qrStands, shelfStrips, doorStickers]: number[],
): S['FieldHub'] {
  return {
    id,
    name,
    city,
    stock: { qrStands, shelfStrips, doorStickers },
    reorderLevel: { qrStands: 10, shelfStrips: 100, doorStickers: 40 },
    low: [],
  };
}

function city(
  name: City,
  launchMonth: string,
  distributorsSigned: number,
  done: ItemId[],
  doneAt: string,
): CityState {
  return {
    city: name,
    launchMonth,
    status: done.length === ITEMS.length ? 'live' : 'preparing',
    distributorsSigned,
    teamStatus: done.includes('field_team_trained') ? 'hired' : 'recruiting',
    checklist: ITEMS.map((id) => ({
      id,
      done: done.includes(id),
      doneAt: done.includes(id) ? doneAt : null,
      doneBy: done.includes(id) ? 'Kabiru Danjuma' : null,
      note: null,
    })),
  };
}

export function sampleField(now: Date): FieldState {
  const doneAt = new Date(now.getTime() - 20 * 86_400_000).toISOString();
  const opening: ItemId[] = [
    'city_manager_hired',
    'kit_printed',
    'language_packs_checked',
    'support_hours_cover_city',
    'intercity_security_protocol',
  ];
  const agents = [
    agent('fa-fatima', 'Fatima Lawal', ['Nyanya'], [38, 32, 8, 170, 6]),
    agent('fa-yusuf', 'Yusuf Adamu', ['Nyanya', 'Karu'], [31, 24, 6, 160, 5]),
    agent('fa-grace', 'Grace Okoro', ['Kubwa'], [29, 23, 7, 150, 5]),
    agent('fa-sani', 'Sani Musa', ['Karu'], [17, 9, 3, 132, 4]),
  ];
  agents[1].bag = { qrStands: 8, shelfStrips: 30, doorStickers: 5 };
  return {
    app: sampleFieldApp(now),
    agents,
    hubs: [
      hub('hub-nyanya', 'Nyanya hub', 'abuja', [40, 300, 120]),
      hub('hub-kubwa', 'Kubwa hub', 'abuja', [25, 180, 15]),
      hub('hub-kawo', 'Kawo hub', 'kaduna', [30, 200, 80]),
    ],
    cities: [
      city('abuja', '2027-01', 4, ITEMS, doneAt),
      city('kaduna', '2027-07', 1, [...opening, 'hub_signed'], doneAt),
      city('kano', '2027-07', 1, opening, doneAt),
    ],
  };
}

const bps = (part: number, whole: number) =>
  whole === 0 ? 0 : Math.floor((part * 10_000) / whole);

export function agentView(a: Agent): S['FieldAgent'] {
  return {
    id: a.id,
    name: a.name,
    city: a.city,
    areas: a.areas,
    supervisorName: a.supervisorName,
    monthlyTarget: a.monthlyTarget,
    onboarded: a.onboarded,
    activated: a.activated,
    activatedBps: bps(a.activated, a.onboarded),
    auditsDone: a.auditsDone,
    auditsDue: a.auditsDue,
    visitsToday: a.visitsToday,
    bonusEarnedKobo: a.activated * SHOP_ACTIVATION_BONUS_KOBO,
    rideAlong: a.rideAlong,
  };
}

export function summaryView(a: Agent): S['FieldAgentSummary'] {
  const v = agentView(a);
  return {
    id: v.id,
    name: v.name,
    areas: v.areas,
    onboarded: v.onboarded,
    activatedBps: v.activatedBps,
    auditsDone: v.auditsDone,
    auditsDue: v.auditsDue,
  };
}

// Ops sees every city; a city manager sees only their own.
function canSee(ctx: Context, city: City | null): ReturnType<Handler> | null {
  if (ctx.user !== 'city_manager') return allowed(ctx, VIEWERS);
  return city === ctx.state.field.app.work.cityManager.city
    ? null
    : error(403, 'forbidden', 'A city manager sees only their own city');
}

function cityOf(ctx: Context): City | null {
  const value = ctx.query.get('city') ?? ctx.params.city ?? 'abuja';
  return ctx.state.field.cities.some((c) => c.city === value)
    ? (value as City)
    : null;
}

const sum = (agents: Agent[], key: keyof Agent) =>
  agents.reduce((total, a) => total + (a[key] as number), 0);

function launchView(ctx: Context, c: CityState): S['CityLaunch'] {
  return {
    city: c.city,
    launchMonth: c.launchMonth,
    status: c.status,
    distributorsSigned: c.distributorsSigned,
    distributorsRequired: CITY_LAUNCH_MIN_DISTRIBUTORS,
    hubs: ctx.state.field.hubs
      .filter((h) => h.city === c.city)
      .map((h) => h.name),
    teamStatus: c.teamStatus,
    checklistDone: c.checklist.filter((i) => i.done).length,
    checklistTotal: c.checklist.length,
  };
}

export const fieldHandlers: Record<string, Handler> = {
  getFieldSummary: (ctx) => {
    const city = cityOf(ctx);
    const refused = canSee(ctx, city);
    if (refused) return refused;
    if (!city) return error(400, 'invalid_city', 'No such city');
    const agents = ctx.state.field.agents.filter((a) => a.city === city);
    const onboarded = sum(agents, 'onboarded');
    const activated = sum(agents, 'activated');
    return ok({
      city,
      month: lagosDate(ctx.now).slice(0, 7),
      shopsVisited: sum(agents, 'visitsThisMonth'),
      onboarded,
      activated,
      activatedBps: bps(activated, onboarded),
      auditsDone: sum(agents, 'auditsDone'),
      auditsDue: sum(agents, 'auditsDue'),
      agents: agents.map(summaryView),
    });
  },

  getFieldAgent: (ctx) => {
    const refused = allowed(ctx, VIEWERS);
    if (refused) return refused;
    const a = ctx.state.field.agents.find((x) => x.id === ctx.params.agentId);
    return a ? ok(agentView(a)) : error(404, 'not_found', 'No such agent');
  },

  assignRideAlong: (ctx) => {
    // The field lead books any agent; a supervisor books only their own agents.
    const supervisor =
      ctx.user === 'field_supervisor'
        ? ctx.state.field.app.work.supervisor
        : null;
    const refused = supervisor ? null : allowed(ctx, FIELD_LEADS);
    if (refused) return refused;
    const a = ctx.state.field.agents.find(
      (x) =>
        x.id === ctx.params.agentId &&
        (!supervisor || x.supervisorName === supervisor.name),
    );
    if (!a) return error(404, 'not_found', 'No such agent');
    const on = (ctx.body as { on?: unknown } | null)?.on;
    if (typeof on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(on))
      return error(400, 'invalid_date', 'Give a date as YYYY-MM-DD');
    if (on < lagosDate(ctx.now))
      return error(400, 'date_passed', 'Pick today or a later day');
    a.rideAlong = { on, supervisorName: a.supervisorName };
    if (supervisor)
      ctx.state.audit.push({
        at: ctx.now.toISOString(),
        actorId: supervisor.id,
        actorName: supervisor.name,
        action: 'field.ride_along',
        target: a.id,
        detail: `${a.supervisorName} on ${on}`,
      });
    else audit(ctx, 'field.ride_along', a.id, `${a.supervisorName} on ${on}`);
    return ok(agentView(a));
  },

  listFieldHubs: (ctx) => {
    const city =
      ctx.user === 'city_manager'
        ? ctx.state.field.app.work.cityManager.city
        : ctx.query.get('city');
    const refused = canSee(ctx, city as City | null);
    if (refused) return refused;
    const kinds = ['qrStands', 'shelfStrips', 'doorStickers'] as (keyof Kit)[];
    return ok({
      items: ctx.state.field.hubs
        .filter((h) => !city || h.city === city)
        .map((h) => ({
          ...h,
          low: kinds.filter((k) => h.stock[k] < h.reorderLevel[k]),
        })),
    });
  },

  listCities: (ctx) =>
    allowed(ctx, VIEWERS) ??
    ok({ items: ctx.state.field.cities.map((c) => launchView(ctx, c)) }),

  getCityChecklist: (ctx) => {
    const refused = allowed(ctx, VIEWERS);
    if (refused) return refused;
    const c = ctx.state.field.cities.find((x) => x.city === ctx.params.city);
    return c
      ? ok({ city: c.city, items: c.checklist })
      : error(404, 'not_found', 'No such city');
  },

  completeChecklistItem: (ctx) => {
    const refused = allowed(ctx, FIELD_LEADS);
    if (refused) return refused;
    const c = ctx.state.field.cities.find((x) => x.city === ctx.params.city);
    const item = c?.checklist.find((i) => i.id === ctx.params.itemId);
    if (!c || !item) return error(404, 'not_found', 'No such checklist item');
    if (item.done) return error(409, 'already_done', 'This item is done');
    const text = (ctx.body as { note?: unknown } | null)?.note;
    if (typeof text !== 'string' || text.trim().length < 3)
      return error(400, 'note_required', 'Say what was done');
    if (
      item.id === 'distributors_signed' &&
      c.distributorsSigned < CITY_LAUNCH_MIN_DISTRIBUTORS
    ) {
      return error(
        409,
        'launch_condition_unmet',
        `A city needs ${CITY_LAUNCH_MIN_DISTRIBUTORS} distributors signed; ${c.city} has ${c.distributorsSigned}`,
      );
    }
    if (
      item.id === 'hub_signed' &&
      !ctx.state.field.hubs.some((h) => h.city === c.city)
    )
      return error(409, 'no_hub', 'Add the hub before marking it signed');
    item.done = true;
    item.doneAt = ctx.now.toISOString();
    item.doneBy = ctx.state.opsUsers[ctx.user as OpsRole].name;
    item.note = text.trim();
    if (item.id === 'field_team_trained') c.teamStatus = 'hired';
    audit(ctx, 'city.checklist', `${c.city}.${item.id}`, item.note);
    return ok({ city: c.city, items: c.checklist });
  },
};
