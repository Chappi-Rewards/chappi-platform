import { describe, expect, it } from 'vitest';
import { FieldCipher, keysFrom, rolesFor } from '../apps/api/src/modules/identity/index.js';
import { AccessTokens } from '../apps/api/src/modules/identity/tokens.js';
import { TokenAuthenticator } from '../apps/api/src/modules/identity/authenticator.js';
import { maskPhone } from '../apps/api/src/modules/identity/identity.service.js';
import { anonymousCallerId } from '../apps/api/src/gateway.js';

const key = (byte: number) => Buffer.alloc(32, byte);

describe('identity keys', () => {
  it('need three 32-byte keys', () => {
    const value = key(1).toString('base64');
    expect(() => keysFrom({})).toThrow('IDENTITY_FIELD_KEY');
    expect(() =>
      keysFrom({ IDENTITY_FIELD_KEY: value, IDENTITY_LOOKUP_KEY: 'short', IDENTITY_TOKEN_KEY: value }),
    ).toThrow('IDENTITY_LOOKUP_KEY');
    expect(
      keysFrom({ IDENTITY_FIELD_KEY: value, IDENTITY_LOOKUP_KEY: value, IDENTITY_TOKEN_KEY: value }).token,
    ).toHaveLength(32);
  });
});

describe('field cipher', () => {
  const cipher = new FieldCipher({ field: key(1), lookup: key(2) });

  it('round-trips and never repeats a ciphertext', () => {
    const a = cipher.encrypt('+2348030000002');
    const b = cipher.encrypt('+2348030000002');
    expect(a.equals(b)).toBe(false);
    expect(a.toString('latin1')).not.toContain('2348030000002');
    expect(cipher.decrypt(a)).toBe('+2348030000002');
  });

  it('refuses a changed or unknown ciphertext', () => {
    const sealed = cipher.encrypt('Amina');
    sealed[sealed.length - 1] ^= 1;
    expect(() => cipher.decrypt(sealed)).toThrow();
    expect(() => cipher.decrypt(Buffer.from([9, 1, 2]))).toThrow('version');
  });

  it('looks up by keyed hash', () => {
    const hash = cipher.lookup('+2348030000002');
    expect(cipher.matches('+2348030000002', hash)).toBe(true);
    expect(cipher.matches('+2348030000003', hash)).toBe(false);
    expect(new FieldCipher({ field: key(1), lookup: key(3) }).lookup('+2348030000002').equals(hash)).toBe(false);
  });
});

describe('access tokens', () => {
  let now = 1_000_000_000_000;
  const tokens = new AccessTokens(key(4), () => now);

  it('verify until they expire', () => {
    const { token, expiresIn } = tokens.issue('user-1', ['shopper']);
    expect(expiresIn).toBe(900);
    expect(tokens.verify(token)).toMatchObject({ sub: 'user-1', roles: ['shopper'] });
    now += expiresIn * 1000;
    expect(tokens.verify(token)).toBeNull();
  });

  it('refuse a token signed with another key or changed', () => {
    const { token } = tokens.issue('user-1', ['shopper']);
    expect(new AccessTokens(key(5), () => now).verify(token)).toBeNull();
    const [prefix, , signature] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'user-1', roles: ['ops_admin'], exp: 9e12 })).toString('base64url');
    expect(tokens.verify(`${prefix}.${forged}.${signature}`)).toBeNull();
    expect(tokens.verify('v2.a.b')).toBeNull();
    expect(tokens.verify('nonsense')).toBeNull();
  });

  it('become the gateway caller only as a Bearer token', async () => {
    const authenticator = new TokenAuthenticator(tokens);
    const { token } = tokens.issue('user-2', ['merchant_owner']);
    const request = (authorization?: string) => ({
      method: 'GET', originalUrl: '/', ip: '192.0.2.1', body: null, headers: { authorization },
    });
    await expect(authenticator.authenticate(request(`Bearer ${token}`))).resolves.toEqual({
      id: 'user-2', roles: ['merchant_owner'],
    });
    await expect(authenticator.authenticate(request(token))).resolves.toBeNull();
    await expect(authenticator.authenticate(request())).resolves.toBeNull();
  });
});

describe('roles and phones', () => {
  it('map memberships to app roles, with shopper for every phone user', () => {
    expect(rolesFor(true, [])).toEqual(['shopper']);
    expect(rolesFor(true, [{ role: 'owner' }, { role: 'cashier' }])).toEqual([
      'shopper', 'merchant_owner', 'merchant_staff',
    ]);
    expect(rolesFor(false, [{ role: 'ops_risk' }, { role: 'brand_finance' }])).toEqual(['ops_fraud', 'brand']);
  });

  it('mask a phone the way the apps show it', () => {
    expect(maskPhone('+2348030000002')).toBe('+234803****002');
  });

  it('give each anonymous address a stable UUID', () => {
    const id = anonymousCallerId('192.0.2.1');
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(anonymousCallerId('192.0.2.1')).toBe(id);
    expect(anonymousCallerId('192.0.2.2')).not.toBe(id);
  });
});
