import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/mobile-core/src/index.js';
import { App, makeApi } from './App.js';
import type { Device } from './device.js';
import { Field } from './field.js';
import { FieldWork } from './fieldwork.js';
import { Onboard } from './onboarding.js';
import { lagosDay, Team } from './team.js';
import { FieldSync, isPending } from './sync.js';
import { MemoryStore } from '../../../packages/mobile-core/src/offline.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import { Session } from './session.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

// A phone whose camera returns a tiny JPEG and whose GPS is in Nyanya.
const phone = (over: Partial<Device> = {}): Device => ({
  takePhoto: async () => ({
    uri: 'file:///shop.jpg',
    base64: '/9j/4AAQSkZJRg==',
  }),
  locate: async () => ({ lat: 9.0347, lng: 7.5926, accuracyMetres: 6 }),
  ...over,
});
const device = phone();

async function signedIn(phone = '0803 000 0021') {
  const holder: { token: string | null } = { token: null };
  const api = makeApi({ newId, device }, () => holder.token);
  const session = new Session(api, newId);
  expect(await session.sendCode(phone)).toBeNull();
  expect(await session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
  holder.token = session.token;
  return { api, session, field: new Field(api, newId) };
}

const render = (element: ReactElement) =>
  renderToStaticMarkup(
    <I18nProvider translator={new Translator()}>{element}</I18nProvider>,
  );

describe('signing in', () => {
  it('lets field staff in by phone code and keeps everyone else out', async () => {
    const api = makeApi({ newId, device }, () => null);
    const session = new Session(api, newId);
    expect(await session.sendCode('0803')).toBe('invalid_phone');
    expect(await session.sendCode('0809 999 9999')).toBe('not_registered');
    expect(await session.sendCode('0803 000 0001')).toBeNull(); // a shop owner
    expect(await session.signIn(SAMPLE_PHONE_CODE)).toBe('not_field');
    expect(session.token).toBeNull();
    const agent = await signedIn();
    expect(agent.session.role).toBe('field_agent');
    expect((await signedIn('0803 000 0022')).session.role).toBe(
      'field_supervisor',
    );
    expect((await signedIn('0803 000 0023')).session.role).toBe('city_manager');
  });
});

describe('the day', () => {
  it("shows the agent's plan and progress", async () => {
    const { field } = await signedIn();
    const today = (await field.today())!;
    expect(today.plan.length).toBeGreaterThan(0);
    expect(today.onboardedThisMonth).toBeLessThanOrEqual(
      today.monthlyTarget + today.onboardedThisMonth,
    );
    const counts = (await field.auditCounts())!;
    expect(counts.done).toBeLessThanOrEqual(counts.due);
  });

  it('records an owner who was out, and a shop that is not interested and why', async () => {
    const { field } = await signedIn();
    const shops = (await field.today())!.plan.filter(
      (p) => p.kind === 'new_shop',
    );
    expect(shops.length).toBeGreaterThan(0);
    const first = (await field.prospect(shops[0]!.id))!;
    expect(first.status).toBe('planned');
    expect(await field.ownerNotIn(first)).toMatchObject({
      status: 'owner_not_in',
    });
    const second = (await field.prospect((shops[1] ?? shops[0]!).id))!;
    const closed = await field.notInterested(second, 'fees');
    expect(closed).toMatchObject({ status: 'not_interested', reason: 'fees' });
  });
});

describe('screens', () => {
  it('opens on sign-in, in the language pack', () => {
    const html = render(<App config={{ newId, device }} />);
    expect(html).toContain('Field team');
    expect(html).toContain('Send code');
  });
});

describe('onboarding', () => {
  it('takes a shop live in four steps, and refuses to finish early', async () => {
    const { api, field } = await signedIn();
    const shop = (await field.today())!.plan.find(
      (p) => p.kind === 'new_shop',
    )!;
    const prospect = (await field.prospect(shop.id))!;
    const onboard = new Onboard(api, device, newId);
    const details = {
      shopName: prospect.shopName,
      ownerName: prospect.ownerName,
      ownerPhone: '0803 777 1180',
      shopType: null,
    };
    expect(await onboard.start(details, prospect.id)).toBe('missing_details');
    expect(
      await onboard.start(
        { ...details, shopType: 'provisions', ownerPhone: '0803' },
        prospect.id,
      ),
    ).toBe('invalid_phone');
    expect(
      await onboard.start({ ...details, shopType: 'provisions' }, prospect.id),
    ).toBeNull();
    expect(await onboard.finish()).toBe('location');

    await onboard.refresh();
    expect(onboard.ownerReady).toBe(true); // the mock owner sets up at once

    expect(await onboard.saveLocation('Motor park gate')).toBe('needs_photo');
    expect(await onboard.takePhoto()).toBeNull();
    expect(onboard.photoUrl).toMatch(/^https:/);
    expect(await onboard.saveLocation('Motor park gate')).toBe(
      'needs_location',
    );
    expect(await onboard.locate()).toBeNull();
    expect(await onboard.saveLocation('ok')).toBe('needs_landmark');
    expect(await onboard.saveLocation('Motor park gate')).toBeNull();
    expect(onboard.onboarding!.location).toMatchObject({
      accuracyMetres: 6,
      landmark: 'Motor park gate',
    });

    expect(
      await onboard.saveKit({
        qrStand: true,
        shelfStrips: 9999,
        doorSticker: true,
        productsAdded: 20,
      }),
    ).toBe('kit_short');
    expect(
      await onboard.saveKit({
        qrStand: true,
        shelfStrips: 2,
        doorSticker: true,
        productsAdded: 20,
      }),
    ).toBeNull();
    expect(onboard.onboarding!.testSale.status).toBe('received');
    expect(await onboard.finish()).toBeNull();
    expect(onboard.onboarding!.storeId).not.toBeNull();
  });

  it("waits on the bank's identity check and reports a phone refusing camera or location", async () => {
    const { api } = await signedIn();
    const onboard = new Onboard(
      api,
      phone({ takePhoto: async () => 'denied', locate: async () => 'denied' }),
      newId,
    );
    expect(
      await onboard.start({
        shopName: 'Garba Provisions',
        ownerName: 'Garba Isa',
        ownerPhone: '0803 555 0000',
        shopType: 'kiosk',
      }),
    ).toBeNull();
    await onboard.refresh();
    expect(onboard.onboarding!.ownerSetup.identity).toBe('failed');
    expect(onboard.ownerReady).toBe(false);
    expect(await onboard.takePhoto()).toBe('photo_denied');
    expect(await onboard.locate()).toBe('location_denied');
    expect(await onboard.finish()).toBe('owner_setup');
  });
});

describe('after onboarding', () => {
  it('lists follow-ups by first sale and records what happened at a visit', async () => {
    const { api } = await signedIn();
    const work = new FieldWork(api, device, newId);
    const list = (await work.followUps())!;
    const shop = list.noSaleYet[0] ?? list.selling[0]!;
    expect(await work.recordVisit(shop, [])).toBe('choose_action');
    const visited = await work.recordVisit(shop, [
      'showed_sale',
      'needs_support',
    ]);
    expect(visited).toMatchObject({ storeId: shop.storeId });
    expect((visited as { visits: unknown[] }).visits.length).toBe(
      shop.visits.length + 1,
    );
    expect(await work.followUp(shop.storeId)).toMatchObject({
      storeId: shop.storeId,
    });
  });

  it('submits an audit only with every answer and a photo', async () => {
    const { api } = await signedIn();
    const work = new FieldWork(api, device, newId);
    const audit = (await work.audits())!.find((a) => a.status === 'due')!;
    const answers = { open: true, realTraffic: false, stripsOnShelf: true };
    expect(
      await work.submitAudit(audit, { ...answers, open: null }, [], ''),
    ).toBe('answer_all');
    expect(await work.submitAudit(audit, answers, [], '')).toBe('needs_photo');
    const photos = (await work.addAuditPhoto([])) as string[];
    expect(photos).toHaveLength(1);
    const done = await work.submitAudit(
      audit,
      answers,
      photos,
      'Strips missing on the malt shelf.',
    );
    expect(done).toMatchObject({
      id: audit.id,
      status: 'done',
      result: { realTraffic: false },
    });
    const denied = new FieldWork(
      api,
      phone({ takePhoto: async () => 'denied' }),
      newId,
    );
    expect(await denied.addAuditPhoto([])).toBe('photo_denied');
    expect(
      await work.addAuditPhoto(Array.from({ length: 10 }, (_, i) => `p${i}`)),
    ).toBe('too_many_photos');
  });

  it("shows the agent's bag and asks the hub for more", async () => {
    const { api } = await signedIn();
    const work = new FieldWork(api, device, newId);
    const kit = (await work.kit())!;
    expect(kit.hubName.length).toBeGreaterThan(0);
    expect(await work.requestKit('doorStickers', 0)).toBe('invalid_quantity');
    expect(await work.requestKit('doorStickers', 500)).toBe('hub_short');
    expect(await work.requestKit('doorStickers', 20)).toMatchObject({
      item: 'doorStickers',
      quantity: 20,
      status: 'requested',
    });
  });
});

describe('supervisors and city managers', () => {
  it("shows the supervisor's agents and books a ride-along", async () => {
    const { api } = await signedIn('0803 000 0022');
    const team = new Team(api, newId);
    const mine = (await team.team())!;
    expect(mine.agents.length).toBeGreaterThan(0);
    const agent = (await team.agent(mine.agents[0]!.id))!;
    expect(agent.name).toBe(mine.agents[0]!.name);
    const on = lagosDay(new Date(), 2);
    expect(await team.rideAlong(agent.id, on)).toMatchObject({
      rideAlong: { on },
    });
  });

  it("shows the city manager the city's month and its hubs, and keeps agents out", async () => {
    const manager = await signedIn('0803 000 0023');
    const city = (await new Team(manager.api, newId).city())!;
    expect(city.summary.city).toBe('abuja');
    expect(city.hubs.every((h) => h.city === 'abuja')).toBe(true);
    const agent = await signedIn();
    expect(await new Team(agent.api, newId).team()).toBeNull();
  });

  it('counts ride-along days in Lagos', () => {
    expect(lagosDay(new Date('2026-12-07T23:30:00Z'), 0)).toBe('2026-12-08');
    expect(lagosDay(new Date('2026-12-07T10:00:00Z'), 1)).toBe('2026-12-08');
  });
});

describe('offline field work', () => {
  // The same API with no connection.
  const unplugged = (api: ChappiApi): ChappiApi => {
    const fail = () => Promise.reject(new TypeError('Network request failed'));
    return { ...api, GET: fail, POST: fail, PUT: fail } as ChappiApi;
  };

  it('keeps outcomes, visits and audits with their photos on the phone, then sends each once', async () => {
    const { api, session, field } = await signedIn();
    const work = new FieldWork(api, device, newId);
    const prospect = (await field.prospect(
      (await field.today())!.plan.find((p) => p.kind === 'new_shop')!.id,
    ))!;
    const shop = (await work.followUps())!.noSaleYet[0]!;
    const audit = (await work.audits())!.find((a) => a.status === 'due')!;

    const store = new MemoryStore();
    const offline = new FieldSync(unplugged(api), store, session.me!.id, newId);
    const offField = new Field(unplugged(api), newId, offline);
    const offWork = new FieldWork(unplugged(api), device, newId, offline);
    expect(await offField.ownerNotIn(prospect)).toBe('saved_offline');
    expect(await offWork.recordVisit(shop, ['added_products'])).toBe(
      'saved_offline',
    );
    const photos = (await offWork.addAuditPhoto([])) as string[];
    expect(isPending(photos[0]!)).toBe(true);
    expect(
      await offWork.submitAudit(
        audit,
        { open: true, realTraffic: true, stripsOnShelf: false },
        photos,
        '',
      ),
    ).toBe('saved_offline');
    expect(offline.state).toMatchObject({ pending: 3, online: false });
    expect(await offline.sync()).toEqual({ sent: 0, remaining: 3 });

    const back = new FieldSync(api, store, session.me!.id, newId);
    expect(await back.sync()).toEqual({ sent: 3, remaining: 0 });
    expect(back.lastSent.map((j) => j.kind)).toEqual([
      'outcome',
      'visit',
      'audit',
    ]);
    expect(await field.prospect(prospect.id)).toMatchObject({
      status: 'owner_not_in',
    });
    const sent = (await work.audits())!.find((a) => a.id === audit.id)!;
    expect(sent.status).toBe('done');
    expect(sent.result!.photoUrls[0]).toMatch(/^https:/);
    expect(await back.sync()).toEqual({ sent: 0, remaining: 0 });
  });

  it('moves work Chappi refuses to its own list', async () => {
    const { api, session } = await signedIn();
    const sync = new FieldSync(api, new MemoryStore(), session.me!.id, newId);
    await sync.save({
      kind: 'visit',
      storeId: 'st-unknown',
      shopName: 'Nowhere',
      actions: ['showed_sale'],
    });
    expect(await sync.sync()).toEqual({ sent: 1, remaining: 0 });
    expect((await sync.refused()).map((j) => j.shopName)).toEqual(['Nowhere']);
  });
});
