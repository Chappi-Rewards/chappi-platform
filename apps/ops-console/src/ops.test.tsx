import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createApi } from '../../../packages/contracts/src/client.js';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { ConsoleProvider } from './console.js';
import { sectionsFor } from './nav.js';
import { Session } from './session.js';
import { SignIn } from './SignIn.js';
import { SupportDesk, waitingMinutes } from './support.js';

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
      '/support',
    ]);

    const finance = await signedIn('0803 000 0013');
    expect(sectionsFor((a) => finance.session.can(a))).toEqual([]);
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
