import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createApi } from '../../../packages/contracts/src/client.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { ConsoleProvider } from './console.js';
import { sectionsFor } from './nav.js';
import { Session } from './session.js';
import { SignIn } from './SignIn.js';
import { ACTION, SettingsView } from './Settings.js';
import { SupportDesk, waitingMinutes } from './support.js';
import { feeShareBps, People } from './people.js';
import { FraudDesk, type FraudCase } from './fraud.js';
import { Finance } from './finance.js';
import { CatalogueReview } from './catalogue.js';
import { FieldOps, lagosDay } from './fieldops.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

async function signedIn(phone: string) {
  const holder: { session?: Session } = {};
  const api = createApi({
    mode: 'mock',
    token: () => holder.session?.token ?? null,
    newKey: newId,
  });
  holder.session = new Session(api, newId);
  expect(await holder.session.sendCode(phone)).toBeNull();
  expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
  return { api, session: holder.session, support: new SupportDesk(api, newId) };
}

describe('signing in to the console', () => {
  it('lets ops staff in with what their roles allow, and keeps everyone else out', async () => {
    const holder: { session?: Session } = {};
    const api = createApi({
      mode: 'mock',
      token: () => holder.session?.token ?? null,
      newKey: newId,
    });
    holder.session = new Session(api, newId);
    expect(await holder.session.sendCode('0803 000 0001')).toBeNull(); // a shop owner
    expect(await holder.session.signIn(SAMPLE_PHONE_CODE)).toBe('not_ops');
    expect(holder.session.token).toBeNull();

    const { session } = await signedIn('0803 000 0011');
    expect(session.roles).toEqual(['ops_support']);
    expect(session.can('answer_support')).toBe(true);
    expect(session.can('approve_payout_runs')).toBe(false);
    expect(sectionsFor((a) => session.can(a)).map((s) => s.href)).toEqual([
      '/merchants',
      '/shoppers',
      '/catalogue',
      '/support',
      '/field',
      '/cities',
      '/settings',
    ]);

    const finance = await signedIn('0803 000 0013');
    expect(
      sectionsFor((a) => finance.session.can(a)).map((s) => s.href),
    ).toEqual([
      '/merchants',
      '/shoppers',
      '/fraud',
      '/finance',
      '/field',
      '/cities',
      '/settings',
    ]);
  });
});

describe('support desk', () => {
  it('answers and resolves a ticket, with the shop beside it', async () => {
    const { api, support } = await signedIn('0803 000 0011');
    const shop = createApi({
      mode: 'mock',
      token: () => 'mock-merchant',
      newKey: newId,
    });
    await shop.POST('/v1/support/tickets', {
      params: { header: { 'Idempotency-Key': newId() } },
      body: {
        subject: 'Sale did not give points',
        text: 'A sale this morning did not give my customer points.',
      },
    });
    void api;
    const open = (await support.inbox('open'))!;
    expect(open.length).toBeGreaterThan(0);
    const ticket = open[0]!;
    expect(
      waitingMinutes(
        ticket,
        Date.parse(ticket.waitingSince ?? ticket.openedAt) + 4 * 60000,
      ),
    ).toBe(ticket.waitingSince ? 4 : null);
    const detail = (await support.ticket(ticket.id))!;
    expect(detail.ticket.id).toBe(ticket.id);
    expect(await support.reply(ticket.id, ' ')).toBe('too_short');
    const replied = await support.reply(
      ticket.id,
      'I can see it. The points are with your customer now.',
    );
    expect(
      (replied as { waitingSince: string | null }).waitingSince,
    ).toBeNull();
    expect(await support.resolve(ticket.id, 'ok')).toBe('too_short');
    expect(
      await support.resolve(
        ticket.id,
        'Explained offline sync; points arrived.',
      ),
    ).toMatchObject({ status: 'resolved' });
    expect(
      (await support.inbox('resolved'))!.some((x) => x.id === ticket.id),
    ).toBe(true);
  });
});

describe('console screens', () => {
  it('opens on sign-in, in the language pack', () => {
    const html = renderToStaticMarkup(
      <ConsoleProvider config={{ newId }}>
        <SignIn />
      </ConsoleProvider>,
    );
    expect(html).toContain('Ops console');
    expect(html).toContain('Send code');
  });
});

describe('merchants and shoppers', () => {
  it('finds a shop, notes it, and lets only the fraud team suspend it with a reason', async () => {
    const support = await signedIn('0803 000 0011');
    const people = new People(support.api, newId);
    const all = (await people.merchants(''))!;
    expect(all.items.length).toBeGreaterThan(0);
    const found = (await people.merchants('Alhaji'))!;
    expect(found.items[0]!.storeId).toBe('st-alhaji-musa');
    const profile = (await people.merchant('st-alhaji-musa'))!;
    expect(profile.merchant.name).toContain('Alhaji');
    expect(await people.addNote('st-alhaji-musa', 'no')).toBe('too_short');
    const noted = await people.addNote(
      'st-alhaji-musa',
      'Owner asked about growth credit.',
    );
    expect((noted as typeof profile).notes.length).toBe(
      profile.notes.length + 1,
    );
    expect(
      await people.setStatus(
        'st-alhaji-musa',
        'suspended',
        'Testing a refusal',
      ),
    ).toBeNull();

    const fraud = new People((await signedIn('0803 000 0012')).api, newId);
    expect(await fraud.setStatus('st-alhaji-musa', 'suspended', 'x')).toBe(
      'too_short',
    );
    expect(
      await fraud.setStatus(
        'st-alhaji-musa',
        'suspended',
        'Payout hold while sales are checked',
      ),
    ).toMatchObject({ merchant: { status: 'suspended' } });
    expect(
      await fraud.setStatus(
        'st-alhaji-musa',
        'active',
        'Checked, sales are real',
      ),
    ).toMatchObject({ merchant: { status: 'active' } });
    expect(feeShareBps(1_900, 100_000)).toBe(190);
  });

  it('finds a shopper by full number, shows their points and completes a data request', async () => {
    // One in-page API: the shopper asks for their data, then support signs in on it.
    const holder: { token: string | null; session?: Session } = {
      token: 'mock-shopper',
    };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token ?? holder.session?.token ?? null,
      newKey: newId,
    });
    await api.POST('/v1/me/data-requests', {
      params: { header: { 'Idempotency-Key': newId() } },
      body: { kind: 'access' },
    });
    const session = new Session(api, newId);
    holder.session = session;
    holder.token = null;
    expect(await session.sendCode('0803 000 0011')).toBeNull();
    expect(await session.signIn(SAMPLE_PHONE_CODE)).toBeNull();
    const people = new People(api, newId);
    expect(await people.findShoppers('0803')).toBe('invalid_phone');
    const [found] = (await people.findShoppers('0803 000 0002')) as Awaited<
      ReturnType<People['findShoppers']>
    > &
      unknown[];
    expect(found).toBeDefined();
    const history = (await people.points(
      (found as { shopperId: string }).shopperId,
    ))!;
    expect(history.balance).toBe((found as { points: number }).points);
    const open = (await people.dataRequests())!.filter(
      (r) => r.status === 'received',
    );
    expect(open.length).toBeGreaterThan(0);
    expect(await people.completeDataRequest(open[0]!.id, 'ok')).toBe(
      'too_short',
    );
    expect(
      await people.completeDataRequest(
        open[0]!.id,
        'Copy sent by email to the shopper.',
      ),
    ).toMatchObject({ status: 'completed' });
  });
});

describe('fraud cases', () => {
  it('holds payouts at once and needs a second person to release or claw back', async () => {
    const holder: { token: string | null } = { token: 'mock-ops-fraud' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const desk = new FraudDesk(api, newId);
    const open = (await desk.cases('open'))!;
    expect(open.length).toBeGreaterThan(0);
    const c = open[0]!;
    expect(
      await desk.hold(c.id, 'lots', 'Malt sales five times baseline'),
    ).toBe('invalid_amount');
    expect(await desk.hold(c.id, '86,500', 'x')).toBe('too_short');
    const held = (await desk.hold(
      c.id,
      '86,500',
      'Malt sales five times baseline',
    )) as FraudCase;
    expect(held).toMatchObject({ status: 'holding', heldKobo: 8_650_000 });

    expect(
      await desk.request(c.id, 'clawback', '', 'Sales were not real'),
    ).toBe('invalid_amount');
    const asked = (await desk.request(
      c.id,
      'release_hold',
      '',
      'Field visit found real traffic',
    )) as typeof held;
    const fraudId = asked.pending!.requestedBy;
    expect(await desk.approve(asked, fraudId)).toBe('same_person');

    holder.token = 'mock-ops-finance';
    expect(await desk.reject(asked, 'someone-else', 'no')).toBe('too_short');
    const released = (await desk.approve(asked, 'someone-else')) as typeof held;
    expect(released.pending).toBeNull();
    expect(released.decisions.at(-1)).toMatchObject({
      action: 'release_hold',
      outcome: 'done',
    });
    expect((await desk.case(c.id))!.status).toBe('cleared');
  });
});

describe('payout runs and the audit log', () => {
  it('sends a run to the bank only after two different people approve it, and logs both', async () => {
    const holder: { token: string | null } = { token: 'mock-ops-finance' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const finance = new Finance(api, newId);
    const run = (await finance.runs())!.find(
      (r) => r.status === 'awaiting_approval',
    )!;
    expect(Finance.left(run)).toBe(2);
    const once = (await finance.approve(run, 'u-not-yet'))!;
    expect(typeof once).toBe('object');
    const after = once as typeof run;
    expect(Finance.left(after)).toBe(1);
    expect(await finance.approve(after, after.approvals[0]!)).toBe(
      'already_approved',
    );

    holder.token = 'mock-ops-admin';
    const sent = (await finance.approve(after, 'u-someone-else')) as typeof run;
    expect(sent.status).toBe('sent');
    expect(await finance.approve(sent, 'anyone')).toBe('sent');
    const log = (await finance.auditLog())!;
    expect(log.items.some((e) => e.target === run.id)).toBe(true);

    holder.token = 'mock-ops-finance';
    expect(await finance.auditLog()).toBeNull(); // the audit log is for admins
  });
});

describe('catalogue review', () => {
  it('approves a new product, merges a duplicate and rejects with a reason the shop sees', async () => {
    const holder: { token: string | null } = { token: 'mock-merchant' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const submit = (name: string, gtin: string | null) =>
      api.POST('/v1/catalogue/submissions', {
        params: { header: { 'Idempotency-Key': newId() } },
        body: {
          clientSubmissionId: `sub-${newId()}`,
          brand: 'Gari Gold',
          name,
          size: '1kg',
          category: 'Grains',
          gtin,
        },
      });
    await submit('Yellow Garri', null);
    await submit('White Garri', null);
    await submit('Brown Garri', null);

    holder.token = 'mock-ops-support';
    const review = new CatalogueReview(api, newId);
    const waiting = (await review.waiting())!.filter(
      (s) => s.decision === 'waiting' && s.product.brand === 'Gari Gold',
    );
    expect(waiting).toHaveLength(3);
    const [first, second, third] = waiting;
    expect(await review.approve(first!.product.id)).toMatchObject({
      status: 'live',
    });
    const matches = (await review.matches(second!))!;
    expect(matches.some((m) => m.id === first!.product.id)).toBe(true);
    expect(
      await review.approve(second!.product.id, first!.product.id),
    ).toMatchObject({ id: first!.product.id });
    expect(await review.reject(third!.product.id, 'no')).toBe('too_short');
    expect(
      await review.reject(
        third!.product.id,
        'Photo and size do not match the pack.',
      ),
    ).toMatchObject({ decision: 'rejected' });
  });
});

describe('field and cities', () => {
  it("shows each city's field month and hubs, and lets admins book ride-alongs and tick the checklist", async () => {
    const holder: { token: string | null } = { token: 'mock-ops-support' };
    const api = createApi({
      mode: 'mock',
      token: () => holder.token,
      newKey: newId,
    });
    const field = new FieldOps(api, newId);
    const abuja = (await field.month('abuja'))!;
    expect(abuja.summary.city).toBe('abuja');
    const agentId = abuja.summary.agents[0]!.id;
    expect((await field.agent(agentId))!.id).toBe(agentId);
    const on = lagosDay(new Date(), 3);
    expect(await field.rideAlong(agentId, on)).toBeNull(); // support may not book

    const cities = (await field.cities())!;
    expect(cities.map((c) => c.city).sort()).toEqual([
      'abuja',
      'kaduna',
      'kano',
    ]);
    const kaduna = (await field.checklist('kaduna'))!;
    const open = kaduna.items.find(
      (i) => !i.done && i.id !== 'distributors_signed',
    )!;
    expect(
      await field.complete('kaduna', open.id, 'Signed with the new manager'),
    ).toBeNull();

    holder.token = 'mock-ops-admin';
    expect(await field.rideAlong(agentId, on)).toMatchObject({
      rideAlong: { on },
    });
    expect(await field.complete('kaduna', open.id, 'no')).toBe('too_short');
    const ticked = (await field.complete(
      'kaduna',
      open.id,
      'Signed with the new manager',
    ))!;
    expect(
      typeof ticked === 'object' &&
        ticked.items.find((i) => i.id === open.id)?.done,
    ).toBe(true);
  });
});

describe('settings', () => {
  it('words every action each role can do from the language pack', async () => {
    const api = createApi({
      mode: 'mock',
      token: () => 'mock-ops-admin',
      newKey: newId,
    });
    const settings = (await api.GET('/v1/ops/settings')).data!;
    const html = renderToStaticMarkup(
      <ConsoleProvider config={{ newId }}>
        <SettingsView />
      </ConsoleProvider>,
    );
    expect(html.length).toBeGreaterThan(0);
    const en = (await import('../../../packages/i18n/packs/en.json')).default
      .strings as Record<string, unknown>;
    const codes = new Set(settings.roles.flatMap((r) => r.canDo));
    for (const code of codes) {
      expect(ACTION[code], code).toBeDefined();
      expect(en[ACTION[code]!], code).toBeTruthy();
    }
    expect(settings.params.some((p) => p.name === 'PAYOUT_RUN_APPROVALS')).toBe(
      true,
    );
  });
});
