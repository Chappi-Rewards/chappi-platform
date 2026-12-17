import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  AUDIT_MAX_PHOTOS,
  CITY_LAUNCH_MIN_DISTRIBUTORS,
  FOLLOW_UP_VISIT_DAYS,
  MONTHLY_STORE_AUDIT_BPS,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../../../packages/config/params.js';
import { recordAudit } from '../../audit.js';
import type { Caller } from '../../gateway.js';
import { publishEvent } from '../../events.js';
import type { PhotoStore } from './photos.js';

type Db = Pool | PoolClient;
type City = 'abuja' | 'kaduna' | 'kano';
type Kit = { qrStands: number; shelfStrips: number; doorStickers: number };
type KitItem = keyof Kit;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const CITIES: City[] = ['abuja', 'kaduna', 'kano'];
const ITEMS: KitItem[] = ['qrStands', 'shelfStrips', 'doorStickers'];
const CHECKLIST = [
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
] as const;
// Fixed ids for the cities, so city actions can sit in the audit log.
const CITY_IDS: Record<City, string> = {
  abuja: '00000000-0000-7000-8000-00000000c171',
  kaduna: '00000000-0000-7000-8000-00000000c172',
  kano: '00000000-0000-7000-8000-00000000c173',
};
const SHOP_TYPES = ['provisions', 'kiosk', 'market_stall', 'pharmacy'] as const;
// Kiosks and market stalls sell what a provisions shop sells.
const STORE_TYPE = { provisions: 'provisions', kiosk: 'provisions', market_stall: 'provisions', pharmacy: 'pharmacy' } as const;
const COLUMN: Record<KitItem, string> = { qrStands: 'qr_stands', shelfStrips: 'shelf_strips', doorStickers: 'door_stickers' };

export interface FieldDependencies {
  pool: Pool;
  photos: PhotoStore;
  identity: {
    userForPhone(client: PoolClient, phone: string): Promise<string>;
    grantStoreOwner(client: PoolClient, userId: string, storeId: string): Promise<void>;
    appUsesSince(db: Db, userId: string, since: Date): Promise<number>;
  };
  stores: {
    createStore(
      client: PoolClient,
      input: { ownerUserId: string; name: string; storeType: 'independent'; shopType: 'provisions' | 'pharmacy'; city: City; area: string; landmark: string; lat: number; lng: number; status: 'onboarding' },
    ): Promise<{ id: string }>;
    activate(client: PoolClient, storeId: string): Promise<void>;
    offerCount(db: Db, storeId: string): Promise<number>;
    activeIn(db: Db, city: string): Promise<{ id: string; name: string; area: string }[]>;
    store(db: Db, storeId: string): Promise<{ id: string; name: string; area: string; city: string }>;
  };
  sales: { salesSummary(db: Db, storeId: string, since: Date): Promise<{ firstAt: Date | null; firstKobo: number | null; count: number; sinceCount: number }> };
  payoutAccount: (db: Db, storeId: string) => Promise<boolean>;
  distributorsIn: (db: Db, city: string) => Promise<number>;
  now?: () => Date;
}

interface Person {
  user_id: string;
  name: string;
  kind: 'agent' | 'supervisor' | 'city_manager';
  city: City;
  areas: string[];
  supervisor_id: string | null;
  hub_id: string | null;
  monthly_target: number;
  bag_qr_stands: number;
  bag_shelf_strips: number;
  bag_door_stickers: number;
}

interface OnboardingRow {
  id: string;
  agent_id: string;
  prospect_id: string | null;
  shop_name: string;
  owner_name: string;
  owner_user_id: string;
  phone_last4: string;
  shop_type: (typeof SHOP_TYPES)[number];
  city: City;
  area: string;
  photo_url: string | null;
  lat: number | null;
  lng: number | null;
  accuracy_m: number | null;
  landmark: string | null;
  qr_stand: boolean | null;
  shelf_strips: number | null;
  door_sticker: boolean | null;
  products_added: number | null;
  store_id: string | null;
  started_at: Date;
  finished_at: Date | null;
}

function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

const lagos = (at: Date) => new Date(at.getTime() + 3_600_000).toISOString().slice(0, 10);
const monthStart = (at: Date) => `${lagos(at).slice(0, 7)}-01`;
const bps = (part: number, whole: number) => (whole === 0 ? 0 : Math.floor((part * 10_000) / whole));
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
const bagOf = (p: Person): Kit => ({ qrStands: p.bag_qr_stands, shelfStrips: p.bag_shelf_strips, doorStickers: p.bag_door_stickers });
const kitUsed = (o: { qr_stand: boolean | null; shelf_strips: number | null; door_sticker: boolean | null }): Kit => ({
  qrStands: o.qr_stand ? 1 : 0,
  shelfStrips: o.shelf_strips ?? 0,
  doorStickers: o.door_sticker ? 1 : 0,
});
const fits = (bag: Kit, used: Kit) => ITEMS.every((k) => bag[k] >= used[k]);

// Field operations (flows/field.md): agents visit planned shops and onboard them with the owner's
// own phone, location and kit, and a test sale; they follow new shops up, run audits and draw kit
// from their hub. Supervisors and city managers see their people; ops runs each city's launch.
export class Field {
  constructor(private readonly deps: FieldDependencies) {}

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private async person(db: Db, userId: string, lock = false): Promise<Person | null> {
    const found = await db.query<Person>(`SELECT * FROM field.people WHERE user_id = $1${lock ? ' FOR UPDATE' : ''}`, [userId]);
    return found.rows[0] ?? null;
  }

  private async agent(db: Db, caller: Caller, lock = false): Promise<Person> {
    const p = await this.person(db, caller.id, lock);
    if (!p || p.kind !== 'agent') throw failure(403, 'forbidden', 'Only a field agent does this');
    return p;
  }

  // Shops an agent onboarded, with whether each has made its first verified sale.
  private async onboarded(db: Db, agentId: string, since?: Date) {
    const found = await db.query<{ store_id: string; shop_name: string; owner_user_id: string; finished_at: Date; products_added: number }>(
      `SELECT store_id, shop_name, owner_user_id, finished_at, products_added FROM field.onboardings
       WHERE agent_id = $1 AND finished_at IS NOT NULL ${since ? 'AND finished_at >= $2' : ''} ORDER BY finished_at`,
      since ? [agentId, since] : [agentId],
    );
    const out = [];
    for (const row of found.rows) {
      const sales = await this.deps.sales.salesSummary(db, row.store_id, new Date(this.now().getTime() - 7 * DAY_MS));
      out.push({ ...row, sales });
    }
    return out;
  }

  private async agentFigures(db: Db, p: Person) {
    const month = new Date(`${monthStart(this.now())}T00:00:00+01:00`);
    const all = await this.onboarded(db, p.user_id);
    const thisMonth = all.filter((o) => o.finished_at >= month);
    const activatedAll = all.filter((o) => o.sales.firstAt).length;
    const audits = await db.query<{ done: string; due: string }>(
      `SELECT count(*) FILTER (WHERE submitted_at IS NOT NULL) AS done, count(*) FILTER (WHERE submitted_at IS NULL) AS due
       FROM field.audits WHERE agent_id = $1 AND month = $2`,
      [p.user_id, monthStart(this.now())],
    );
    const today = lagos(this.now());
    const visits = await db.query<{ n: string }>(
      `SELECT (SELECT count(*) FROM field.follow_up_visits WHERE agent_id = $1 AND visit_on = $2)
            + (SELECT count(*) FROM field.onboardings WHERE agent_id = $1 AND platform.lagos_date(started_at) = $2) AS n`,
      [p.user_id, today],
    );
    return {
      all,
      thisMonth,
      onboarded: thisMonth.length,
      activated: thisMonth.filter((o) => o.sales.firstAt).length,
      activatedAll,
      pendingAll: all.length - activatedAll,
      auditsDone: Number(audits.rows[0].done),
      auditsDue: Number(audits.rows[0].due),
      visitsToday: Number(visits.rows[0].n),
    };
  }

  private async agentView(db: Db, p: Person) {
    const f = await this.agentFigures(db, p);
    const supervisor = p.supervisor_id ? await this.person(db, p.supervisor_id) : null;
    const ride = await db.query<{ ride_on: string; supervisor_id: string }>(
      `SELECT to_char(ride_on, 'YYYY-MM-DD') AS ride_on, supervisor_id FROM field.ride_alongs WHERE agent_id = $1 AND ride_on >= $2 ORDER BY ride_on LIMIT 1`,
      [p.user_id, lagos(this.now())],
    );
    const rideWith = ride.rows[0] ? await this.person(db, ride.rows[0].supervisor_id) : null;
    return {
      id: p.user_id,
      name: p.name,
      city: p.city,
      areas: p.areas,
      supervisorName: supervisor?.name ?? '',
      monthlyTarget: p.monthly_target,
      onboarded: f.onboarded,
      activated: f.activated,
      activatedBps: bps(f.activated, f.onboarded),
      auditsDone: f.auditsDone,
      auditsDue: f.auditsDue,
      visitsToday: f.visitsToday,
      bonusEarnedKobo: f.activatedAll * SHOP_ACTIVATION_BONUS_KOBO,
      rideAlong: ride.rows[0] ? { on: ride.rows[0].ride_on, supervisorName: rideWith?.name ?? '' } : null,
    };
  }

  private async summary(db: Db, p: Person) {
    const v = await this.agentView(db, p);
    return { id: v.id, name: v.name, areas: v.areas, onboarded: v.onboarded, activatedBps: v.activatedBps, auditsDone: v.auditsDone, auditsDue: v.auditsDue };
  }

  async today(db: Db, caller: Caller) {
    const p = await this.agent(db, caller);
    const f = await this.agentFigures(db, p);
    const today = lagos(this.now());
    const prospects = await db.query<{ id: string; shop_name: string; area: string; landmark: string; planned_at: Date | null }>(
      `SELECT id, shop_name, area, landmark, planned_at FROM field.prospects
       WHERE agent_id = $1 AND status IN ('planned', 'owner_not_in') AND (planned_at IS NULL OR platform.lagos_date(planned_at) <= $2)
       ORDER BY planned_at NULLS LAST, id`,
      [p.user_id, today],
    );
    const shops = await this.followUps(db, caller);
    const follow = [...shops.noSaleYet, ...shops.selling].filter((x) => x.nextVisitOn !== null && x.nextVisitOn <= today);
    const audits = (await this.audits(db, caller)).items.filter((a) => a.status === 'due');
    return {
      agentId: p.user_id,
      areas: p.areas,
      onboardedToday: f.all.filter((o) => lagos(o.finished_at) === today).length,
      onboardedThisMonth: f.onboarded,
      monthlyTarget: p.monthly_target,
      bonusEarnedKobo: f.activatedAll * SHOP_ACTIVATION_BONUS_KOBO,
      bonusPendingKobo: f.pendingAll * SHOP_ACTIVATION_BONUS_KOBO,
      plan: [
        ...prospects.rows.map((r) => ({ kind: 'new_shop' as const, id: r.id, name: r.shop_name, detail: [r.area, r.landmark].filter(Boolean).join(', '), plannedAt: r.planned_at?.toISOString() ?? null })),
        ...follow.map((x) => ({ kind: 'follow_up' as const, id: x.storeId, name: x.shopName, detail: `Day ${x.day}`, plannedAt: null })),
        ...audits.map((a) => ({ kind: 'audit' as const, id: a.id, name: a.shopName, detail: a.area, plannedAt: null })),
      ],
    };
  }

  private prospectView(r: Record<string, unknown>) {
    return {
      id: r.id as string,
      shopName: r.shop_name as string,
      area: r.area as string,
      landmark: r.landmark as string,
      plannedAt: (r.planned_at as Date | null)?.toISOString() ?? null,
      ownerName: r.owner_name as string,
      phoneLast4: r.phone_last4 as string,
      source: r.source as string,
      referredBy: (r.referred_by as string | null) ?? null,
      status: r.status as string,
      reason: (r.reason as string | null) ?? null,
    };
  }

  private async prospectRow(db: Db, agentId: string, id: string, lock = false) {
    if (!UUID.test(id)) return null;
    const found = await db.query(`SELECT * FROM field.prospects WHERE id = $1 AND agent_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, agentId]);
    return found.rows[0] ?? null;
  }

  async prospect(db: Db, caller: Caller, id: string) {
    const p = await this.agent(db, caller);
    const row = await this.prospectRow(db, p.user_id, id);
    if (!row) throw failure(404, 'not_found', 'No such shop');
    return this.prospectView(row);
  }

  async prospectOutcome(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const p = await this.agent(client, caller);
    const row = await this.prospectRow(client, p.user_id, id, true);
    if (!row) throw failure(404, 'not_found', 'No such shop');
    if (row.status !== 'planned' && row.status !== 'owner_not_in') throw failure(409, `prospect_${row.status}`, 'This visit is closed');
    if (body.outcome === 'owner_not_in') {
      await client.query(`UPDATE field.prospects SET status = 'owner_not_in' WHERE id = $1`, [id]);
    } else if (body.outcome === 'not_interested') {
      if (!['fees', 'no_smartphone', 'thinking', 'other'].includes(String(body.reason))) throw failure(400, 'reason_required', 'Say why the shop is not interested');
      await client.query(`UPDATE field.prospects SET status = 'not_interested', reason = $2 WHERE id = $1`, [id, body.reason]);
    } else {
      throw failure(400, 'invalid_outcome', 'Say what happened');
    }
    await publishEvent(client, { schema: 'field', aggregateType: 'prospect', aggregateId: id, eventType: 'prospect.visited', payload: { prospectId: id, outcome: body.outcome } });
    return this.prospectView((await this.prospectRow(client, p.user_id, id))!);
  }

  // Onboarding.
  private async onboardingRow(db: Db, agentId: string, id: string, lock = false): Promise<OnboardingRow | null> {
    if (!UUID.test(id)) return null;
    const found = await db.query<OnboardingRow>(`SELECT * FROM field.onboardings WHERE id = $1 AND agent_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, agentId]);
    return found.rows[0] ?? null;
  }

  private async onboardingView(db: Db, o: OnboardingRow) {
    const uses = await this.deps.identity.appUsesSince(db, o.owner_user_id, new Date(0));
    const sale = o.store_id ? await this.deps.sales.salesSummary(db, o.store_id, o.started_at) : null;
    return {
      id: o.id,
      prospectId: o.prospect_id,
      shopName: o.shop_name,
      ownerName: o.owner_name,
      phoneLast4: o.phone_last4,
      shopType: o.shop_type,
      city: o.city,
      area: o.area,
      // Signing in with the code sent to the phone checks the owner holds it; a bank identity
      // check (BVN or NIN) joins when the partner's adapter does.
      ownerSetup: {
        appInstalled: uses > 0,
        identity: uses > 0 ? ('checked' as const) : ('waiting' as const),
        payoutAccount: o.store_id ? await this.deps.payoutAccount(db, o.store_id) : false,
      },
      location:
        o.lat === null ? null : { photoUrl: o.photo_url!, lat: o.lat, lng: o.lng!, accuracyMetres: o.accuracy_m!, landmark: o.landmark! },
      kit: o.qr_stand === null ? null : { qrStand: o.qr_stand, shelfStrips: o.shelf_strips!, doorSticker: o.door_sticker!, productsAdded: o.products_added! },
      testSale: sale?.firstAt ? { status: 'received' as const, amountKobo: sale.firstKobo } : { status: 'waiting' as const, amountKobo: null },
      storeId: o.store_id,
      startedAt: o.started_at.toISOString(),
      finishedAt: o.finished_at?.toISOString() ?? null,
    };
  }

  async startOnboarding(client: PoolClient, caller: Caller, body: Record<string, unknown>): Promise<unknown> {
    const p = await this.agent(client, caller);
    if (typeof body.clientOnboardingId === 'string') {
      const again = await client.query<OnboardingRow>('SELECT * FROM field.onboardings WHERE agent_id = $1 AND client_onboarding_id = $2', [p.user_id, body.clientOnboardingId]);
      if (again.rows[0]) return this.onboardingView(client, again.rows[0]);
    }
    const { clientOnboardingId, shopName, ownerName, ownerPhone, shopType, prospectId } = body;
    if (
      !text(clientOnboardingId, 8, 64) ||
      !text(shopName, 2, 80) ||
      !text(ownerName, 2, 80) ||
      typeof ownerPhone !== 'string' ||
      !/^\+234[0-9]{10}$/.test(ownerPhone) ||
      !SHOP_TYPES.includes(shopType as (typeof SHOP_TYPES)[number])
    ) {
      throw failure(400, 'invalid_onboarding', 'Give the shop name, owner, phone and shop type');
    }
    const prospect = prospectId === undefined ? null : await this.prospectRow(client, p.user_id, String(prospectId), true);
    if (prospectId !== undefined && !prospect) throw failure(404, 'not_found', 'No such shop');
    const ownerId = await this.deps.identity.userForPhone(client, ownerPhone);
    if (ownerId === caller.id) throw failure(409, 'phone_in_use', 'This owner already has a Chappi shop or onboarding');
    const taken = await client.query('SELECT 1 FROM field.onboardings WHERE owner_user_id = $1', [ownerId]);
    if (taken.rows[0]) throw failure(409, 'phone_in_use', 'This owner already has a Chappi shop or onboarding');
    const made = await client.query<OnboardingRow>(
      `INSERT INTO field.onboardings (agent_id, client_onboarding_id, prospect_id, shop_name, owner_name, owner_user_id, phone_last4, shop_type, city, area, started_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [p.user_id, clientOnboardingId, prospect?.id ?? null, shopName.trim(), ownerName.trim(), ownerId, ownerPhone.slice(-4), shopType, p.city, prospect?.area ?? p.areas[0] ?? p.city, this.now()],
    );
    if (prospect) await client.query(`UPDATE field.prospects SET status = 'onboarding', reason = NULL WHERE id = $1`, [prospect.id]);
    await publishEvent(client, { schema: 'field', aggregateType: 'onboarding', aggregateId: made.rows[0].id, eventType: 'onboarding.started', payload: { onboardingId: made.rows[0].id, agentId: p.user_id } });
    return this.onboardingView(client, made.rows[0]);
  }

  async getOnboarding(db: Db, caller: Caller, id: string) {
    const p = await this.agent(db, caller);
    const o = await this.onboardingRow(db, p.user_id, id);
    if (!o) throw failure(404, 'not_found', 'No such onboarding');
    return this.onboardingView(db, o);
  }

  private async open(client: PoolClient, caller: Caller, id: string): Promise<{ p: Person; o: OnboardingRow }> {
    const p = await this.agent(client, caller, true);
    const o = await this.onboardingRow(client, p.user_id, id, true);
    if (!o) throw failure(404, 'not_found', 'No such onboarding');
    if (o.finished_at) throw failure(409, 'onboarding_done', 'The shop is already live');
    return { p, o };
  }

  // The shop's place: the store is made here, not yet trading, so the owner can set it up.
  async setLocation(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const { o } = await this.open(client, caller, id);
    const { photoUrl, lat, lng, accuracyMetres, landmark } = body;
    if (
      !text(photoUrl, 1, 500) ||
      typeof lat !== 'number' ||
      lat < 4 ||
      lat > 14 ||
      typeof lng !== 'number' ||
      lng < 2 ||
      lng > 15 ||
      !Number.isSafeInteger(accuracyMetres) ||
      (accuracyMetres as number) < 0 ||
      !text(landmark, 3, 120)
    ) {
      throw failure(400, 'invalid_location', 'Add a shop photo, a location in Nigeria and a landmark');
    }
    let storeId = o.store_id;
    if (!storeId) {
      storeId = (
        await this.deps.stores.createStore(client, {
          ownerUserId: o.owner_user_id,
          name: o.shop_name,
          storeType: 'independent',
          shopType: STORE_TYPE[o.shop_type],
          city: o.city,
          area: o.area,
          landmark: landmark.trim(),
          lat,
          lng,
          status: 'onboarding',
        })
      ).id;
      await this.deps.identity.grantStoreOwner(client, o.owner_user_id, storeId);
    }
    await client.query(
      `UPDATE field.onboardings SET photo_url = $2, lat = $3, lng = $4, accuracy_m = $5, landmark = $6, store_id = $7 WHERE id = $1`,
      [o.id, photoUrl.trim(), lat, lng, accuracyMetres, landmark.trim(), storeId],
    );
    return this.onboardingView(client, (await this.onboardingRow(client, o.agent_id, o.id))!);
  }

  async setKit(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const { p, o } = await this.open(client, caller, id);
    const { qrStand, shelfStrips, doorSticker, productsAdded } = body;
    if (typeof qrStand !== 'boolean' || typeof doorSticker !== 'boolean' || !Number.isSafeInteger(shelfStrips) || (shelfStrips as number) < 0 || !Number.isSafeInteger(productsAdded) || (productsAdded as number) < 0) {
      throw failure(400, 'invalid_kit', 'Say which kit was placed and how many products were added');
    }
    const kit = { qr_stand: qrStand, shelf_strips: shelfStrips as number, door_sticker: doorSticker };
    if (!fits(bagOf(p), kitUsed(kit))) throw failure(409, 'kit_short', 'Your bag does not hold this much kit; request more from the hub');
    await client.query(`UPDATE field.onboardings SET qr_stand = $2, shelf_strips = $3, door_sticker = $4, products_added = $5 WHERE id = $1`, [o.id, qrStand, shelfStrips, doorSticker, productsAdded]);
    return this.onboardingView(client, (await this.onboardingRow(client, o.agent_id, o.id))!);
  }

  async finish(client: PoolClient, caller: Caller, id: string) {
    const { p, o } = await this.open(client, caller, id);
    const view = await this.onboardingView(client, o);
    const missing =
      view.ownerSetup.identity !== 'checked' || !view.ownerSetup.payoutAccount
        ? 'owner_setup'
        : !view.location
          ? 'location'
          : !view.kit
            ? 'kit'
            : view.testSale.status !== 'received'
              ? 'test_sale'
              : null;
    if (missing) throw failure(409, `${missing}_missing`, `Finish the ${missing.replace('_', ' ')} step first`);
    const used = kitUsed(o);
    if (!fits(bagOf(p), used)) throw failure(409, 'kit_short', 'Your bag does not hold this much kit; request more from the hub');
    await client.query(
      `UPDATE field.people SET bag_qr_stands = bag_qr_stands - $2, bag_shelf_strips = bag_shelf_strips - $3, bag_door_stickers = bag_door_stickers - $4 WHERE user_id = $1`,
      [p.user_id, used.qrStands, used.shelfStrips, used.doorStickers],
    );
    await this.deps.stores.activate(client, o.store_id!);
    await client.query('UPDATE field.onboardings SET finished_at = $2 WHERE id = $1', [o.id, this.now()]);
    if (o.prospect_id) await client.query(`UPDATE field.prospects SET status = 'onboarded' WHERE id = $1`, [o.prospect_id]);
    await publishEvent(client, {
      schema: 'field',
      aggregateType: 'onboarding',
      aggregateId: o.id,
      eventType: 'onboarding.finished',
      payload: { onboardingId: o.id, agentId: p.user_id, storeId: o.store_id },
    });
    return this.onboardingView(client, (await this.onboardingRow(client, o.agent_id, o.id))!);
  }

  // Kit.
  private async hub(db: Db, hubId: string, lock = false) {
    const found = await db.query<{ id: string; name: string; city: City; qr_stands: number; shelf_strips: number; door_stickers: number; reorder_qr_stands: number; reorder_shelf_strips: number; reorder_door_stickers: number }>(
      `SELECT * FROM field.hubs WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [hubId],
    );
    return found.rows[0];
  }

  async kit(db: Db, caller: Caller) {
    const p = await this.agent(db, caller);
    const hub = await this.hub(db, p.hub_id!);
    return { bag: bagOf(p), hubId: hub.id, hubName: hub.name };
  }

  async requestKit(client: PoolClient, caller: Caller, body: Record<string, unknown>) {
    const p = await this.agent(client, caller);
    const { item, quantity } = body;
    if (!ITEMS.includes(item as KitItem) || !Number.isSafeInteger(quantity) || (quantity as number) < 1 || (quantity as number) > 500) {
      throw failure(400, 'invalid_request', 'Pick a kit item and a quantity from 1 to 500');
    }
    const hub = await this.hub(client, p.hub_id!, true);
    const asked = await client.query<{ n: string }>(
      `SELECT coalesce(sum(quantity), 0) AS n FROM field.kit_requests WHERE hub_id = $1 AND item = $2 AND status = 'requested'`,
      [hub.id, item],
    );
    const stock = hub[COLUMN[item as KitItem] as 'qr_stands'];
    if (stock - Number(asked.rows[0].n) < (quantity as number)) throw failure(409, 'hub_short', `${hub.name} does not have that many; ask the city manager`);
    const made = await client.query<{ id: string; requested_at: Date }>(
      `INSERT INTO field.kit_requests (agent_id, hub_id, item, quantity, requested_at) VALUES ($1, $2, $3, $4, $5) RETURNING id, requested_at`,
      [p.user_id, hub.id, item, quantity, this.now()],
    );
    await publishEvent(client, { schema: 'field', aggregateType: 'kit_request', aggregateId: made.rows[0].id, eventType: 'kit.requested', payload: { hubId: hub.id, item, quantity } });
    return { id: made.rows[0].id, hubId: hub.id, hubName: hub.name, item, quantity, status: 'requested', requestedAt: made.rows[0].requested_at.toISOString() };
  }

  // Follow-ups: the agent's shops in their first FOLLOW_UP_VISIT_DAYS, with what they have done.
  async followUps(db: Db, caller: Caller) {
    const p = await this.agent(db, caller);
    const window = FOLLOW_UP_VISIT_DAYS[FOLLOW_UP_VISIT_DAYS.length - 1];
    const since = new Date(this.now().getTime() - (window + 7) * DAY_MS);
    const shops = await this.onboarded(db, p.user_id, since);
    type FollowUp = {
      storeId: string;
      shopName: string;
      onboardedOn: string;
      day: number;
      appOpens: number;
      verifiedSales: number;
      salesThisWeek: number;
      productsAdded: number;
      firstSaleOn: string | null;
      nextVisitOn: string | null;
      visits: { on: string; actions: string[] }[];
    };
    const noSaleYet: FollowUp[] = [];
    const selling: FollowUp[] = [];
    const today = lagos(this.now());
    for (const shop of shops) {
      const visits = await db.query<{ visit_on: string; actions: string[] }>(
        `SELECT to_char(visit_on, 'YYYY-MM-DD') AS visit_on, actions FROM field.follow_up_visits WHERE store_id = $1 ORDER BY visit_on`,
        [shop.store_id],
      );
      const onboardedOn = lagos(shop.finished_at);
      const day = Math.floor((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${onboardedOn}T00:00:00Z`).getTime()) / DAY_MS);
      const due = FOLLOW_UP_VISIT_DAYS.map((d) => lagos(new Date(shop.finished_at.getTime() + d * DAY_MS))).filter(
        (on, i) => visits.rows.length <= i && on >= (visits.rows.at(-1)?.visit_on ?? ''),
      );
      const item = {
        storeId: shop.store_id,
        shopName: shop.shop_name,
        onboardedOn,
        day,
        appOpens: await this.deps.identity.appUsesSince(db, shop.owner_user_id, shop.finished_at),
        verifiedSales: shop.sales.count,
        salesThisWeek: shop.sales.sinceCount,
        productsAdded: await this.deps.stores.offerCount(db, shop.store_id),
        firstSaleOn: shop.sales.firstAt ? lagos(shop.sales.firstAt) : null,
        nextVisitOn: due[0] ?? null,
        visits: visits.rows.map((v) => ({ on: v.visit_on, actions: v.actions })),
      };
      (shop.sales.firstAt ? selling : noSaleYet).push(item);
    }
    const all = await this.onboarded(db, p.user_id);
    const activated = all.filter((o) => o.sales.firstAt).length;
    return { noSaleYet, selling, bonusEarnedKobo: activated * SHOP_ACTIVATION_BONUS_KOBO, bonusPendingKobo: (all.length - activated) * SHOP_ACTIVATION_BONUS_KOBO };
  }

  async recordVisit(client: PoolClient, caller: Caller, storeId: string, body: Record<string, unknown>) {
    const p = await this.agent(client, caller);
    const mine = UUID.test(storeId) ? await client.query('SELECT 1 FROM field.onboardings WHERE agent_id = $1 AND store_id = $2 AND finished_at IS NOT NULL', [p.user_id, storeId]) : { rows: [] };
    if (!mine.rows[0]) throw failure(404, 'not_found', 'No such shop in your follow-ups');
    const actions = Array.isArray(body.actions) ? [...new Set(body.actions as unknown[])] : [];
    if (!actions.length || actions.some((a) => !['showed_sale', 'added_products', 'needs_support'].includes(String(a)))) {
      throw failure(400, 'invalid_visit', 'Say what happened at the visit');
    }
    await client.query(
      `INSERT INTO field.follow_up_visits (agent_id, store_id, visit_on, actions) VALUES ($1, $2, $3, $4)
       ON CONFLICT (store_id, visit_on) DO UPDATE SET actions = excluded.actions`,
      [p.user_id, storeId, lagos(this.now()), actions],
    );
    await publishEvent(client, { schema: 'field', aggregateType: 'store', aggregateId: storeId, eventType: 'follow_up.visited', payload: { storeId, agentId: p.user_id, actions } });
    const list = await this.followUps(client, caller);
    return [...list.noSaleYet, ...list.selling].find((f) => f.storeId === storeId)!;
  }

  // Audits.
  private async auditView(db: Db, row: { id: string; store_id: string; kind: string; campaign_name: string | null; due_on: string; result: unknown; submitted_at: Date | null }) {
    const store = await this.deps.stores.store(db, row.store_id);
    return {
      id: row.id,
      storeId: row.store_id,
      shopName: store.name,
      area: store.area,
      kind: row.kind,
      campaignName: row.campaign_name,
      dueOn: row.due_on,
      status: row.submitted_at ? ('done' as const) : ('due' as const),
      result: row.result ?? null,
    };
  }

  async audits(db: Db, caller: Caller) {
    const p = await this.agent(db, caller);
    const found = await db.query<{ id: string; store_id: string; kind: string; campaign_name: string | null; due_on: string; result: unknown; submitted_at: Date | null }>(
      `SELECT id, store_id, kind, campaign_name, to_char(due_on, 'YYYY-MM-DD') AS due_on, result, submitted_at FROM field.audits
       WHERE agent_id = $1 AND (submitted_at IS NULL OR month = $2) ORDER BY due_on, id`,
      [p.user_id, monthStart(this.now())],
    );
    const items = [];
    for (const row of found.rows) items.push(await this.auditView(db, row));
    return { items };
  }

  async submitAudit(client: PoolClient, caller: Caller, id: string, body: Record<string, unknown>) {
    const p = await this.agent(client, caller);
    const found = UUID.test(id)
      ? await client.query<{ id: string; store_id: string; kind: string; campaign_name: string | null; due_on: string; result: unknown; submitted_at: Date | null }>(
          `SELECT id, store_id, kind, campaign_name, to_char(due_on, 'YYYY-MM-DD') AS due_on, result, submitted_at FROM field.audits WHERE id = $1 AND agent_id = $2 FOR UPDATE`,
          [id, p.user_id],
        )
      : { rows: [] };
    const row = found.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such audit');
    if (row.submitted_at) throw failure(409, 'audit_done', 'This audit is already submitted');
    const { open, realTraffic, stripsOnShelf, photoUrls, note } = body;
    if (
      typeof open !== 'boolean' ||
      typeof realTraffic !== 'boolean' ||
      typeof stripsOnShelf !== 'boolean' ||
      !Array.isArray(photoUrls) ||
      !photoUrls.length ||
      photoUrls.length > AUDIT_MAX_PHOTOS ||
      photoUrls.some((u) => !text(u, 1, 500)) ||
      typeof note !== 'string' ||
      note.length > 1000
    ) {
      throw failure(400, 'invalid_audit', `Answer each check and add 1 to ${AUDIT_MAX_PHOTOS} photos`);
    }
    const result = { open, realTraffic, stripsOnShelf, photoUrls, note };
    await client.query('UPDATE field.audits SET result = $2, submitted_at = $3 WHERE id = $1', [id, JSON.stringify(result), this.now()]);
    await publishEvent(client, { schema: 'field', aggregateType: 'audit', aggregateId: id, eventType: 'audit.submitted', payload: { auditId: id, storeId: row.store_id, kind: row.kind, open, realTraffic, stripsOnShelf } });
    return this.auditView(client, { ...row, result, submitted_at: this.now() });
  }

  // The worker's monthly pass: MONTHLY_STORE_AUDIT_BPS of each city's active stores (at least one)
  // get a random audit, shared among the city's agents.
  async scheduleAudits(client: PoolClient): Promise<number> {
    const month = monthStart(this.now());
    const due = lagos(new Date(new Date(`${month}T00:00:00+01:00`).getTime() + 27 * DAY_MS));
    let made = 0;
    for (const city of CITIES) {
      const agents = await client.query<{ user_id: string }>(`SELECT user_id FROM field.people WHERE kind = 'agent' AND city = $1 ORDER BY user_id`, [city]);
      if (!agents.rows.length) continue;
      const already = await client.query<{ n: string }>(
        `SELECT count(*) AS n FROM field.audits a JOIN field.people p ON p.user_id = a.agent_id WHERE a.kind = 'random' AND a.month = $1 AND p.city = $2`,
        [month, city],
      );
      if (Number(already.rows[0].n) > 0) continue;
      const stores = await this.deps.stores.activeIn(client, city);
      if (!stores.length) continue;
      const count = Math.max(1, Math.floor((stores.length * MONTHLY_STORE_AUDIT_BPS) / 10_000));
      const picked = [...stores].sort(() => Math.random() - 0.5).slice(0, count);
      for (const [i, store] of picked.entries()) {
        await client.query(
          `INSERT INTO field.audits (store_id, agent_id, kind, due_on, month) VALUES ($1, $2, 'random', $3, $4) ON CONFLICT DO NOTHING`,
          [store.id, agents.rows[i % agents.rows.length].user_id, due, month],
        );
        made += 1;
      }
    }
    return made;
  }

  // Supervisors.
  private async supervisor(db: Db, caller: Caller): Promise<Person> {
    const p = await this.person(db, caller.id);
    if (!p || p.kind !== 'supervisor') throw failure(403, 'forbidden', 'Only a field supervisor sees a team');
    return p;
  }

  async team(db: Db, caller: Caller) {
    const s = await this.supervisor(db, caller);
    const agents = await db.query<Person>(`SELECT * FROM field.people WHERE supervisor_id = $1 AND kind = 'agent' ORDER BY name`, [s.user_id]);
    const items = [];
    for (const a of agents.rows) items.push(await this.summary(db, a));
    return { supervisorName: s.name, areas: s.areas, agents: items };
  }

  async teamAgent(db: Db, caller: Caller, agentId: string) {
    const s = await this.supervisor(db, caller);
    const a = UUID.test(agentId) ? await this.person(db, agentId) : null;
    if (!a || a.kind !== 'agent' || a.supervisor_id !== s.user_id) throw failure(404, 'not_found', 'Not one of your agents');
    return this.agentView(db, a);
  }

  // Ops: a city manager sees only their own city.
  private async cityFor(db: Db, caller: Caller, asked: unknown): Promise<City> {
    if (caller.roles.includes('city_manager') && !caller.roles.includes('ops_admin')) {
      const me = await this.person(db, caller.id);
      if (!me) throw failure(403, 'forbidden', 'A city manager sees only their own city');
      if (asked !== undefined && asked !== me.city) throw failure(403, 'forbidden', 'A city manager sees only their own city');
      return me.city;
    }
    const city = (asked ?? 'abuja') as City;
    if (!CITIES.includes(city)) throw failure(400, 'invalid_city', 'No such city');
    return city;
  }

  async citySummary(db: Db, caller: Caller, asked: unknown) {
    const city = await this.cityFor(db, caller, asked);
    const agents = await db.query<Person>(`SELECT * FROM field.people WHERE kind = 'agent' AND city = $1 ORDER BY name`, [city]);
    const month = new Date(`${monthStart(this.now())}T00:00:00+01:00`);
    let onboarded = 0;
    let activated = 0;
    let auditsDone = 0;
    let auditsDue = 0;
    const summaries = [];
    for (const a of agents.rows) {
      const f = await this.agentFigures(db, a);
      onboarded += f.onboarded;
      activated += f.activated;
      auditsDone += f.auditsDone;
      auditsDue += f.auditsDue;
      summaries.push(await this.summary(db, a));
    }
    const visited = await db.query<{ n: string }>(
      `SELECT (SELECT count(*) FROM field.onboardings o JOIN field.people p ON p.user_id = o.agent_id WHERE p.city = $1 AND o.started_at >= $2)
            + (SELECT count(*) FROM field.follow_up_visits v JOIN field.people p ON p.user_id = v.agent_id WHERE p.city = $1 AND v.visit_on >= $2::date)
            + (SELECT count(*) FROM field.prospects r JOIN field.people p ON p.user_id = r.agent_id WHERE p.city = $1 AND r.status IN ('owner_not_in', 'not_interested')) AS n`,
      [city, month],
    );
    return {
      city,
      month: monthStart(this.now()).slice(0, 7),
      shopsVisited: Number(visited.rows[0].n),
      onboarded,
      activated,
      activatedBps: bps(activated, onboarded),
      auditsDone,
      auditsDue,
      agents: summaries,
    };
  }

  async opsAgent(db: Db, caller: Caller, agentId: string) {
    const a = UUID.test(agentId) ? await this.person(db, agentId) : null;
    if (!a || a.kind !== 'agent') throw failure(404, 'not_found', 'No such agent');
    await this.cityFor(db, caller, a.city);
    return this.agentView(db, a);
  }

  // The field lead books any agent; a supervisor books only their own.
  async rideAlong(client: PoolClient, caller: Caller, agentId: string, body: Record<string, unknown>) {
    const me = await this.person(client, caller.id);
    const a = UUID.test(agentId) ? await this.person(client, agentId) : null;
    const isLead = caller.roles.includes('ops_admin') || caller.roles.includes('city_manager');
    if (!a || a.kind !== 'agent' || (!isLead && a.supervisor_id !== me?.user_id)) throw failure(404, 'not_found', 'No such agent');
    if (!isLead && me?.kind !== 'supervisor') throw failure(403, 'forbidden', 'Only a field lead or supervisor books a ride-along');
    if (caller.roles.includes('city_manager') && !caller.roles.includes('ops_admin')) await this.cityFor(client, caller, a.city);
    const on = body.on;
    if (typeof on !== 'string' || !DATE.test(on)) throw failure(400, 'invalid_date', 'Give a date as YYYY-MM-DD');
    if (on < lagos(this.now())) throw failure(400, 'date_passed', 'Pick today or a later day');
    await client.query(
      `INSERT INTO field.ride_alongs (agent_id, ride_on, supervisor_id, booked_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (agent_id, ride_on) DO UPDATE SET supervisor_id = excluded.supervisor_id, booked_by = excluded.booked_by`,
      [a.user_id, on, a.supervisor_id, caller.id],
    );
    const supervisor = await this.person(client, a.supervisor_id!);
    await recordAudit(client, {
      actor: caller,
      action: 'field.ride_along',
      entity: { schema: 'field', table: 'people', id: a.user_id },
      reason: `${supervisor?.name ?? ''} on ${on}`,
    });
    return this.agentView(client, a);
  }

  async hubs(db: Db, caller: Caller, asked: unknown) {
    const city = caller.roles.includes('city_manager') && !caller.roles.includes('ops_admin') ? await this.cityFor(db, caller, asked) : (asked as City | undefined);
    const found = await db.query<{ id: string; name: string; city: City; qr_stands: number; shelf_strips: number; door_stickers: number; reorder_qr_stands: number; reorder_shelf_strips: number; reorder_door_stickers: number }>(
      `SELECT * FROM field.hubs WHERE ($1::text IS NULL OR city = $1) ORDER BY city, name`,
      [city ?? null],
    );
    return {
      items: found.rows.map((h) => {
        const stock = { qrStands: h.qr_stands, shelfStrips: h.shelf_strips, doorStickers: h.door_stickers };
        const reorderLevel = { qrStands: h.reorder_qr_stands, shelfStrips: h.reorder_shelf_strips, doorStickers: h.reorder_door_stickers };
        return { id: h.id, name: h.name, city: h.city, stock, reorderLevel, low: ITEMS.filter((k) => stock[k] < reorderLevel[k]) };
      }),
    };
  }

  // City launches.
  async cities(db: Db) {
    const found = await db.query<{ city: City; launch_month: string; status: 'preparing' | 'live' }>(
      `SELECT city, to_char(launch_month, 'YYYY-MM') AS launch_month, status FROM field.cities ORDER BY launch_month, city`,
    );
    const items = [];
    for (const c of found.rows) {
      const hubs = await db.query<{ name: string }>('SELECT name FROM field.hubs WHERE city = $1 ORDER BY name', [c.city]);
      const agents = await db.query<{ n: string }>(`SELECT count(*) AS n FROM field.people WHERE city = $1 AND kind = 'agent'`, [c.city]);
      const done = await db.query<{ n: string }>('SELECT count(*) AS n FROM field.checklist WHERE city = $1', [c.city]);
      items.push({
        city: c.city,
        launchMonth: c.launch_month,
        status: c.status,
        distributorsSigned: await this.deps.distributorsIn(db, c.city),
        distributorsRequired: CITY_LAUNCH_MIN_DISTRIBUTORS,
        hubs: hubs.rows.map((h) => h.name),
        teamStatus: Number(agents.rows[0].n) > 0 ? ('hired' as const) : ('recruiting' as const),
        checklistDone: Number(done.rows[0].n),
        checklistTotal: CHECKLIST.length,
      });
    }
    return { items };
  }

  async checklist(db: Db, city: string) {
    if (!CITIES.includes(city as City)) throw failure(404, 'not_found', 'No such city');
    const done = await db.query<{ item_id: string; done_at: Date; done_by: string; note: string }>('SELECT item_id, done_at, done_by, note FROM field.checklist WHERE city = $1', [city]);
    return {
      city,
      items: CHECKLIST.map((id) => {
        const d = done.rows.find((r) => r.item_id === id);
        return { id, done: Boolean(d), doneAt: d?.done_at.toISOString() ?? null, doneBy: d?.done_by ?? null, note: d?.note ?? null };
      }),
    };
  }

  async completeItem(client: PoolClient, caller: Caller, city: string, itemId: string, body: Record<string, unknown>) {
    if (!CITIES.includes(city as City) || !CHECKLIST.includes(itemId as (typeof CHECKLIST)[number])) throw failure(404, 'not_found', 'No such checklist item');
    if (caller.roles.includes('city_manager') && !caller.roles.includes('ops_admin')) await this.cityFor(client, caller, city);
    const already = await client.query('SELECT 1 FROM field.checklist WHERE city = $1 AND item_id = $2', [city, itemId]);
    if (already.rows[0]) throw failure(409, 'already_done', 'This item is done');
    if (!text(body.note, 3, 1000)) throw failure(400, 'note_required', 'Say what was done');
    if (itemId === 'distributors_signed') {
      const signed = await this.deps.distributorsIn(client, city);
      if (signed < CITY_LAUNCH_MIN_DISTRIBUTORS) {
        throw failure(409, 'launch_condition_unmet', `A city needs ${CITY_LAUNCH_MIN_DISTRIBUTORS} distributors signed; ${city} has ${signed}`);
      }
    }
    if (itemId === 'hub_signed' && !(await client.query('SELECT 1 FROM field.hubs WHERE city = $1', [city])).rows[0]) {
      throw failure(409, 'no_hub', 'Add the hub before marking it signed');
    }
    await client.query('INSERT INTO field.checklist (city, item_id, done_by, note, done_at) VALUES ($1, $2, $3, $4, $5)', [city, itemId, caller.id, body.note.trim(), this.now()]);
    const count = await client.query<{ n: string }>('SELECT count(*) AS n FROM field.checklist WHERE city = $1', [city]);
    if (Number(count.rows[0].n) === CHECKLIST.length) await client.query(`UPDATE field.cities SET status = 'live' WHERE city = $1`, [city]);
    await recordAudit(client, {
      actor: caller,
      action: 'city.checklist_done',
      entity: { schema: 'field', table: 'cities', id: CITY_IDS[city as City] },
      reason: `${itemId}: ${body.note.trim()}`,
    });
    return this.checklist(client, city);
  }

  async photo(db: Db, id: string): Promise<Buffer | null> {
    if (!UUID.test(id)) return null;
    const found = await db.query<{ data: Buffer | null }>('SELECT data FROM field.photos WHERE id = $1', [id]);
    return found.rows[0]?.data ?? null;
  }

  // Photos taken in the field go to the photo store; the URL goes in onboardings and audits.
  async uploadPhoto(client: PoolClient, caller: Caller, body: Record<string, unknown>) {
    if (body.contentType !== 'image/jpeg' || typeof body.dataBase64 !== 'string' || body.dataBase64.length < 4) {
      throw failure(400, 'invalid_photo', 'Send a JPEG photo');
    }
    const data = Buffer.from(body.dataBase64, 'base64');
    if (data.length < 3 || data[0] !== 0xff || data[1] !== 0xd8) throw failure(400, 'invalid_photo', 'Send a JPEG photo');
    if (data.length > 5 * 1024 * 1024) throw failure(413, 'photo_too_large', 'Photos are at most 5 MB');
    const stored = await this.deps.photos.put(client, { uploadedBy: caller.id, contentType: 'image/jpeg', data });
    return { url: stored.url, bytes: data.length };
  }
}
