import { describe, expect, it } from 'vitest';
import {
  WebTokens,
  type SigningKeySource,
} from '../apps/api/src/modules/identity/web-tokens.js';
import { webSignIn } from '../apps/api/src/runtime.js';
import { signingKey } from './web-keys.js';

const ISSUER = 'https://auth.test/realms/chappi';

describe('Keycloak tokens', () => {
  let now = 1_800_000_000_000;
  const key = signingKey('k1');
  let fetches = 0;
  let published = [key.jwk];
  const source: SigningKeySource = {
    keys: async () => {
      fetches++;
      return published;
    },
  };
  const tokens = new WebTokens(
    source,
    ISSUER,
    new Set(['ops-console']),
    () => now,
  );
  const claims = (extra: Record<string, unknown> = {}) => ({
    iss: ISSUER,
    sub: 'kc-1',
    azp: 'ops-console',
    typ: 'Bearer',
    acr: 'mfa',
    phone_number: '+2348030000014',
    exp: Math.floor(now / 1000) + 300,
    ...extra,
  });

  it('accept a token Keycloak signed for an allowed client', async () => {
    await expect(tokens.verify(key.token(claims()))).resolves.toEqual({
      sub: 'kc-1',
      azp: 'ops-console',
      acr: 'mfa',
      phone: '+2348030000014',
      exp: Math.floor(now / 1000) + 300,
    });
  });

  it('refuse other issuers, clients, types, expired, early or changed tokens', async () => {
    for (const extra of [
      { iss: 'https://evil.test/realms/chappi' },
      { azp: 'brand-hub' },
      { typ: 'Refresh' },
      { exp: Math.floor(now / 1000) },
      { nbf: Math.floor(now / 1000) + 60 },
      { sub: 5 },
    ]) {
      await expect(tokens.verify(key.token(claims(extra)))).resolves.toBeNull();
    }
    const [head, , signature] = key.token(claims()).split('.');
    const forged = Buffer.from(
      JSON.stringify(claims({ sub: 'kc-2' })),
    ).toString('base64url');
    await expect(
      tokens.verify(`${head}.${forged}.${signature}`),
    ).resolves.toBeNull();
    await expect(
      tokens.verify(key.token(claims(), { alg: 'HS256' })),
    ).resolves.toBeNull();
    await expect(tokens.verify('a.b')).resolves.toBeNull();
    await expect(tokens.verify('!!.!!.!!')).resolves.toBeNull();
    await expect(
      tokens.verify(signingKey('k1').token(claims())),
    ).resolves.toBeNull();
  });

  it('fetch keys again for a new key, but not more than once a minute', async () => {
    const rotated = signingKey('k2');
    const before = fetches;
    await expect(tokens.verify(rotated.token(claims()))).resolves.toBeNull();
    published = [key.jwk, rotated.jwk];
    await expect(tokens.verify(rotated.token(claims()))).resolves.toBeNull();
    expect(fetches).toBe(before);
    now += 61_000;
    await expect(
      tokens.verify(rotated.token(claims())),
    ).resolves.not.toBeNull();
    expect(fetches).toBe(before + 1);
  });

  it('come from Keycloak only when the realm is configured, over HTTPS in production', () => {
    expect(webSignIn({})).toBeUndefined();
    expect(webSignIn({ KEYCLOAK_ISSUER: `${ISSUER}/` })).toMatchObject({
      issuer: ISSUER,
      clients: ['ops-console', 'brand-hub', 'supplier-portal'],
    });
    expect(
      webSignIn({ KEYCLOAK_ISSUER: ISSUER, KEYCLOAK_CLIENTS: 'ops-console, ' })
        ?.clients,
    ).toEqual(['ops-console']);
    expect(() =>
      webSignIn({
        KEYCLOAK_ISSUER: 'http://kc/realms/chappi',
        NODE_ENV: 'production',
      }),
    ).toThrow('HTTPS');
  });
});
