import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { REFRESH_TOKEN_DAYS } from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { Caller } from '../../gateway.js';
import { FieldCipher } from './cipher.js';
import { SignInCodes } from './codes.js';
import { rolesFor } from './roles.js';
import type { SendCode } from './send-code.js';
import { AccessTokens, newRefreshToken, refreshTokenHash } from './tokens.js';

export interface Me {
  id: string;
  phone: string;
  name: string;
  roles: string[];
  language: string | null;
  storeIds: string[];
  supplierId?: string | null;
  homeAreaId?: string | null;
}

export interface Session {
  token: string;
  expiresIn: number;
  refreshToken: string;
  me: Me;
}

const PHONE = /^\+234[0-9]{10}$/;
const CODE = /^[0-9]{6}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

export function failure(status: number, error: string, message: string): HttpException {
  return new HttpException({ error, message }, status);
}

export function maskPhone(phone: string): string {
  return `${phone.slice(0, 7)}****${phone.slice(-3)}`;
}

// A shop staff session: one store, one device, the staff role only.
export interface StaffScope {
  storeId: string;
  deviceId: string;
}

export interface IdentityDependencies {
  pool: Pool;
  cipher: FieldCipher;
  codes: SignInCodes;
  sendCode: SendCode;
  tokens: AccessTokens;
}

// Provided to Nest as a ready-made value by identity() in identity.module.ts.
export class IdentityService {
  constructor(private readonly deps: IdentityDependencies) {}

  private phoneKey(phone: string): string {
    return this.deps.cipher.lookup(phone).toString('hex');
  }

  async sendCode(phone: unknown, device: string): Promise<{ sentTo: string }> {
    if (typeof phone !== 'string' || !PHONE.test(phone)) {
      throw failure(400, 'invalid_phone', 'Give the phone as +234 and 10 digits');
    }
    const deviceKey = this.deps.cipher.lookup(`device:${device}`).toString('hex');
    const issued = await this.deps.codes.issue(this.phoneKey(phone), deviceKey);
    if ('retryAfter' in issued) {
      throw new HttpException(
        { error: 'too_many_codes', message: 'Wait before asking for another code', retryAfter: issued.retryAfter },
        429,
      );
    }
    try {
      await this.deps.sendCode.send(phone, issued.code);
    } catch {
      await this.deps.codes.release(this.phoneKey(phone));
      throw failure(503, 'code_not_sent', 'The code could not be sent; try again');
    }
    return { sentTo: maskPhone(phone) };
  }

  // A phone that has never signed in becomes a shopper account here.
  async signIn(client: PoolClient, phone: unknown, code: unknown): Promise<Session> {
    if (typeof phone !== 'string' || !PHONE.test(phone)) {
      throw failure(400, 'invalid_phone', 'Give the phone as +234 and 10 digits');
    }
    if (typeof code !== 'string' || !CODE.test(code)) {
      throw failure(400, 'wrong_code', 'That code is not right');
    }
    const checked = await this.deps.codes.check(this.phoneKey(phone), code);
    if (checked === 'none') throw failure(400, 'code_expired', 'Ask for a new code');
    if (checked === 'wrong') throw failure(400, 'wrong_code', 'That code is not right');

    const userId = await this.userForPhone(client, phone);
    return this.startSession(client, userId);
  }

  // The keyed hash of a phone, for other modules that must match a number without keeping it.
  phoneHash(phone: string): Buffer {
    return this.deps.cipher.lookup(phone);
  }

  // The account for a phone number, made if the number has none (a shopper verified at the till
  // without the app). A closed account is refused.
  async userForPhone(client: PoolClient, phone: string): Promise<string> {
    if (!PHONE.test(phone)) throw failure(400, 'invalid_phone', 'Give the phone as +234 and 10 digits');
    const lookup = this.deps.cipher.lookup(phone);
    const found = await client.query<{ id: string; status: string }>(
      'SELECT id, status FROM identity.users WHERE phone_hash = $1 FOR UPDATE',
      [lookup],
    );
    if (found.rows[0] && found.rows[0].status !== 'active') {
      throw failure(403, 'account_closed', 'This account cannot sign in');
    }
    if (found.rows[0]) return found.rows[0].id;
    const created = await client.query<{ id: string }>(
      'INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, $2) ON CONFLICT (phone_hash) DO NOTHING RETURNING id',
      [lookup, this.deps.cipher.encrypt(phone)],
    );
    if (!created.rows[0]) return this.userForPhone(client, phone);
    const userId = created.rows[0].id;
    await publishEvent(client, {
      schema: 'identity',
      aggregateType: 'user',
      aggregateId: userId,
      eventType: 'user.created',
      payload: { userId },
    });
    return userId;
  }

  // Swaps a refresh token for a new pair. A token used twice signals theft: every session of
  // that user ends.
  async refresh(client: PoolClient, refreshToken: unknown): Promise<Session> {
    if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
      throw failure(401, 'signed_out', 'Sign in again');
    }
    const row = await client.query<{
      id: string;
      user_id: string;
      device_id: string | null;
      revoked: boolean;
      expired: boolean;
    }>(
      `SELECT id, user_id, device_id, revoked_at IS NOT NULL AS revoked, expires_at <= now() AS expired
       FROM identity.refresh_tokens WHERE token_hash = $1 FOR UPDATE`,
      [refreshTokenHash(refreshToken)],
    );
    const token = row.rows[0];
    if (!token) throw failure(401, 'signed_out', 'Sign in again');
    if (token.revoked) {
      // Outside the request's transaction, which rolls back with the error below.
      await this.deps.pool.query(
        'UPDATE identity.refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [token.user_id],
      );
      throw failure(401, 'signed_out', 'Sign in again');
    }
    if (token.expired) throw failure(401, 'signed_out', 'Sign in again');
    await client.query('UPDATE identity.refresh_tokens SET revoked_at = now() WHERE id = $1', [token.id]);
    const user = await client.query<{ status: string }>('SELECT status FROM identity.users WHERE id = $1', [
      token.user_id,
    ]);
    if (user.rows[0]?.status !== 'active') throw failure(401, 'signed_out', 'Sign in again');
    if (!token.device_id) return this.startSession(client, token.user_id);
    // A staff session stays one only while the shop device and the staff membership last.
    const staff = await client.query<{ store_id: string }>(
      `SELECT d.store_id FROM identity.devices d
       JOIN identity.memberships m ON m.org_type = 'store' AND m.org_id = d.store_id
         AND m.user_id = $2 AND m.revoked_at IS NULL AND m.role <> 'owner'
       WHERE d.id = $1 AND d.trusted AND d.revoked_at IS NULL`,
      [token.device_id, token.user_id],
    );
    const store = staff.rows[0]?.store_id;
    if (!store) throw failure(401, 'signed_out', 'Sign in again');
    return this.startSession(client, token.user_id, { storeId: store, deviceId: token.device_id });
  }

  async signOut(client: PoolClient, userId: string, refreshToken: unknown): Promise<{ signedOut: true }> {
    if (typeof refreshToken === 'string') {
      await client.query(
        'UPDATE identity.refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND user_id = $2 AND revoked_at IS NULL',
        [refreshTokenHash(refreshToken), userId],
      );
    }
    return { signedOut: true };
  }

  async setLanguage(client: PoolClient, userId: string, language: unknown): Promise<Me> {
    if (typeof language !== 'string' || !LANGUAGE.test(language)) {
      throw failure(400, 'invalid_language', 'Give a language pack code such as en or ha');
    }
    await client.query('UPDATE identity.users SET language = $2 WHERE id = $1', [userId, language]);
    return this.me(client, userId);
  }

  // How to reach a person, for Notifications: their phone and the push tokens of their phones.
  async contactOf(userId: string): Promise<{ phone?: string; pushTokens?: string[] } | null> {
    const found = await this.deps.pool.query<{ phone_enc: Buffer | null }>(
      `SELECT phone_enc FROM identity.users WHERE id = $1 AND status = 'active'`,
      [userId],
    );
    const row = found.rows[0];
    if (!row) return null;
    const devices = await this.deps.pool.query<{ push_token_enc: Buffer }>(
      `SELECT push_token_enc FROM identity.devices
       WHERE user_id = $1 AND push_token_enc IS NOT NULL AND revoked_at IS NULL
       ORDER BY coalesce(last_seen_at, registered_at) DESC LIMIT 5`,
      [userId],
    );
    const pushTokens = devices.rows.map((d) => this.deps.cipher.decrypt(d.push_token_enc));
    return {
      ...(row.phone_enc ? { phone: this.deps.cipher.decrypt(row.phone_enc) } : {}),
      ...(pushTokens.length ? { pushTokens } : {}),
    };
  }

  // Keeps the push token of the phone the person uses now. A token already known (the same
  // phone, perhaps for someone else before) moves to this person.
  async setPushToken(client: PoolClient, userId: string, body: Record<string, unknown>) {
    const { token, platform, app } = body;
    if (typeof token !== 'string' || token.length < 10 || token.length > 4096) {
      throw failure(400, 'invalid_token', 'Give the push token the phone gave');
    }
    if (platform !== 'android' && platform !== 'ios') throw failure(400, 'invalid_platform', 'Platform is android or ios');
    if (app !== 'shopper' && app !== 'merchant' && app !== 'field') {
      throw failure(400, 'invalid_app', 'App is shopper, merchant or field');
    }
    const hash = this.deps.cipher.lookup(`push:${token}`);
    const saved = await client.query<{ id: string }>(
      `INSERT INTO identity.devices (user_id, platform, app, push_token_enc, push_token_hash, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (push_token_hash) DO UPDATE
         SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, app = EXCLUDED.app,
             last_seen_at = now(), revoked_at = NULL
       RETURNING id`,
      [userId, platform, app, this.deps.cipher.encrypt(token), hash],
    );
    return { deviceId: saved.rows[0].id };
  }

  // The brands a person works for, for Brand Hub routes.
  // Ops console: a person as support sees them (name, last four digits, language, joined).
  async card(db: Pool | PoolClient, userId: string): Promise<{ id: string; name: string; phoneLast4: string; language: string | null; joinedOn: string } | null> {
    const found = await db.query<{ id: string; phone_enc: Buffer | null; language: string | null; created_at: Date; name_enc: Buffer | null }>(
      `SELECT u.id, u.phone_enc, u.language, u.created_at, p.name_enc FROM identity.users u
       LEFT JOIN identity.shopper_profiles p ON p.user_id = u.id WHERE u.id = $1`,
      [userId],
    );
    const row = found.rows[0];
    if (!row) return null;
    let phone = '';
    try {
      phone = row.phone_enc ? this.deps.cipher.decrypt(row.phone_enc) : '';
    } catch {
      phone = '';
    }
    return {
      id: row.id,
      name: row.name_enc ? this.deps.cipher.decrypt(row.name_enc) : '',
      phoneLast4: phone.slice(-4).padStart(4, '0'),
      language: row.language,
      joinedOn: new Date(row.created_at.getTime() + 3_600_000).toISOString().slice(0, 10),
    };
  }

  async userIdForPhone(db: Pool | PoolClient, phone: string): Promise<string | null> {
    if (!PHONE.test(phone)) return null;
    const found = await db.query<{ id: string }>('SELECT id FROM identity.users WHERE phone_hash = $1', [this.deps.cipher.lookup(phone)]);
    return found.rows[0]?.id ?? null;
  }

  // How many people hold each Chappi staff role.
  async staffCounts(db: Pool | PoolClient): Promise<Map<string, number>> {
    const found = await db.query<{ role: string; n: string }>(
      `SELECT role, count(DISTINCT user_id) AS n FROM identity.memberships WHERE org_type = 'chappi' AND revoked_at IS NULL GROUP BY role`,
    );
    return new Map(found.rows.map((r) => [r.role, Number(r.n)]));
  }

  // Field onboarding: the owner of a new store, and how often they have used the app since.
  async grantStoreOwner(client: PoolClient, userId: string, storeId: string): Promise<void> {
    await client.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role) VALUES ($1, 'store', $2, 'owner') ON CONFLICT DO NOTHING`,
      [userId, storeId],
    );
  }

  async appUsesSince(db: Pool | PoolClient, userId: string, since: Date): Promise<number> {
    const found = await db.query<{ n: string }>('SELECT count(*) AS n FROM identity.refresh_tokens WHERE user_id = $1 AND issued_at >= $2', [userId, since]);
    return Number(found.rows[0].n);
  }

  async supplierIdsOf(userId: string): Promise<string[]> {
    const found = await this.deps.pool.query<{ org_id: string }>(
      `SELECT org_id FROM identity.memberships WHERE user_id = $1 AND org_type = 'supplier' AND revoked_at IS NULL`,
      [userId],
    );
    return found.rows.map((row) => row.org_id);
  }

  async brandIdsOf(userId: string): Promise<string[]> {
    const found = await this.deps.pool.query<{ org_id: string }>(
      `SELECT org_id FROM identity.memberships WHERE user_id = $1 AND org_type = 'brand' AND revoked_at IS NULL`,
      [userId],
    );
    return found.rows.map((row) => row.org_id);
  }

  // A staff session sees only its store and the staff role.
  async meForRead(caller: Caller): Promise<Me> {
    const me = await this.me(this.deps.pool, caller.id);
    // A web session (Keycloak) carries no shopper role: show the roles it was given.
    if (!caller.storeId && !caller.roles.includes('shopper')) return { ...me, roles: caller.roles };
    if (!caller.storeId) return me;
    return { id: me.id, phone: me.phone, name: me.name, roles: caller.roles, language: me.language, storeIds: [caller.storeId] };
  }

  async me(db: Pool | PoolClient, userId: string): Promise<Me> {
    const user = await db.query<{
      phone_enc: Buffer | null;
      language: string | null;
      name_enc: Buffer | null;
      home_area_id: string | null;
    }>(
      `SELECT u.phone_enc, u.language, p.name_enc, p.home_area_id
       FROM identity.users u LEFT JOIN identity.shopper_profiles p ON p.user_id = u.id
       WHERE u.id = $1 AND u.status = 'active'`,
      [userId],
    );
    const row = user.rows[0];
    if (!row) throw failure(401, 'signed_out', 'Sign in again');
    const memberships = await db.query<{ org_type: string; org_id: string; role: string }>(
      'SELECT org_type, org_id, role FROM identity.memberships WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at',
      [userId],
    );
    const supplier = memberships.rows.find((m) => m.org_type === 'supplier');
    return {
      id: userId,
      phone: row.phone_enc ? this.deps.cipher.decrypt(row.phone_enc) : '',
      name: row.name_enc ? this.deps.cipher.decrypt(row.name_enc) : '',
      roles: rolesFor(row.phone_enc !== null, memberships.rows),
      language: row.language,
      storeIds: memberships.rows.filter((m) => m.org_type === 'store').map((m) => m.org_id),
      ...(supplier ? { supplierId: supplier.org_id } : {}),
      ...(row.home_area_id ? { homeAreaId: row.home_area_id } : {}),
    };
  }

  async startSession(client: PoolClient, userId: string, staff?: StaffScope): Promise<Session> {
    const full = await this.me(client, userId);
    const me: Me = staff
      ? { id: full.id, phone: full.phone, name: full.name, roles: ['merchant_staff'], language: full.language, storeIds: [staff.storeId] }
      : full;
    const refresh = newRefreshToken();
    await client.query(
      `INSERT INTO identity.refresh_tokens (user_id, device_id, token_hash, expires_at)
       VALUES ($1, $2, $3, now() + make_interval(days => $4))`,
      [userId, staff?.deviceId ?? null, refresh.hash, REFRESH_TOKEN_DAYS],
    );
    const access = this.deps.tokens.issue(userId, me.roles, staff?.storeId);
    return { token: access.token, expiresIn: access.expiresIn, refreshToken: refresh.token, me };
  }
}
