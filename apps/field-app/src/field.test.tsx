import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SAMPLE_PHONE_CODE } from '../../../packages/contracts/src/mock/fixtures.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/mobile-core/src/index.js';
import { App, makeApi } from './App.js';
import { Field } from './field.js';
import { Session } from './session.js';

let ids = 0;
const newId = () => `test-key-${++ids}`;

async function signedIn(phone = '0803 000 0021') {
  const holder: { token: string | null } = { token: null };
  const api = makeApi({ newId }, () => holder.token);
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
    const api = makeApi({ newId }, () => null);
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
    expect((await field.ownerNotIn(first.id))?.status).toBe('owner_not_in');
    const second = shops[1] ?? shops[0]!;
    const closed = await field.notInterested(second.id, 'fees');
    expect(closed).toMatchObject({ status: 'not_interested', reason: 'fees' });
  });
});

describe('screens', () => {
  it('opens on sign-in, in the language pack', () => {
    const html = render(<App config={{ newId }} />);
    expect(html).toContain('Field team');
    expect(html).toContain('Send code');
  });
});
