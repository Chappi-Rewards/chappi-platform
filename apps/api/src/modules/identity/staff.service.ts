import { randomBytes } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {
  STAFF_PIN_DIGITS,
  STAFF_PIN_LOCK_MINUTES,
  STAFF_PIN_MAX_ATTEMPTS,
} from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { Caller } from '../../gateway.js';
import type { FieldCipher } from './cipher.js';
import { failure, maskPhone, type IdentityService, type Session } from './identity.service.js';
import { hashPin, pinMatches } from './pins.js';
import { refreshTokenHash } from './tokens.js';

export type StoreRole = 'owner' | 'store_manager' | 'cashier';
const STAFF_ROLES = new Set(['store_manager', 'cashier']);
const PHONE = /^\+234[0-9]{10}$/;
const PIN = new RegExp(`^[0-9]{${STAFF_PIN_DIGITS}}$`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface StaffMember {
  userId: string;
  name: string;
  role: StoreRole;
  phone: string;
}

export interface PinRedis {
  eval(script: string, numberOfKeys: number, ...args: (string | number)[]): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

// Counts a wrong PIN; at the limit the counter becomes a lock for STAFF_PIN_LOCK_MINUTES.
const wrongPinScript = `
local wrong = redis.call('INCR', KEYS[1])
if wrong == 1 then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
if wrong >= tonumber(ARGV[1]) then redis.call('EXPIRE', KEYS[1], ARGV[2]) end
return wrong
`;
const lockedScript = `return tonumber(redis.call('GET', KEYS[1]) or '0')`;

export interface StaffDependencies {
  pool: Pool;
  redis: PinRedis;
  cipher: FieldCipher;
  pepper: Buffer;
  identity: IdentityService;
}

const uuidOr404 = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !UUID.test(value)) throw failure(404, 'not_found', `No such ${what}`);
  return value;
};

// Shop staff and shop devices. Only the store's owner manages them.
export class StaffService {
  constructor(private readonly deps: StaffDependencies) {}

  // The caller's role at a store, or null. A staff session counts only for its own store.
  async storeRole(db: Pool | PoolClient, caller: Caller, storeId: string): Promise<StoreRole | null> {
    if (!UUID.test(storeId)) return null;
    if (caller.storeId && caller.storeId !== storeId) return null;
    const found = await db.query<{ role: StoreRole }>(
      `SELECT role FROM identity.memberships
       WHERE user_id = $1 AND org_type = 'store' AND org_id = $2 AND revoked_at IS NULL`,
      [caller.id, storeId],
    );
    const role = found.rows[0]?.role ?? null;
    if (caller.storeId && role === 'owner') return null;
    return role;
  }

  private async requireOwner(db: Pool | PoolClient, caller: Caller, storeId: unknown): Promise<string> {
    const store = uuidOr404(storeId, 'store');
    if ((await this.storeRole(db, caller, store)) !== 'owner') {
      throw failure(403, 'owner_only', 'Only the shop owner can do this');
    }
    return store;
  }

  async registerDevice(
    client: PoolClient,
    caller: Caller,
    storeId: unknown,
    platform: unknown,
  ): Promise<{ deviceId: string; deviceSecret: string }> {
    const store = await this.requireOwner(client, caller, storeId);
    if (platform !== 'android' && platform !== 'ios') {
      throw failure(400, 'invalid_platform', 'Platform is android or ios');
    }
    const secret = randomBytes(32).toString('base64url');
    const created = await client.query<{ id: string }>(
      `INSERT INTO identity.devices (user_id, platform, app, trusted, store_id, secret_hash)
       VALUES ($1, $2, 'merchant', true, $3, $4) RETURNING id`,
      [caller.id, platform, store, refreshTokenHash(secret)],
    );
    return { deviceId: created.rows[0].id, deviceSecret: secret };
  }

  // Ends the device and every staff session on it.
  async revokeDevice(client: PoolClient, caller: Caller, storeId: unknown, deviceId: unknown) {
    const store = await this.requireOwner(client, caller, storeId);
    const device = uuidOr404(deviceId, 'device');
    const revoked = await client.query(
      `UPDATE identity.devices SET revoked_at = now()
       WHERE id = $1 AND store_id = $2 AND revoked_at IS NULL`,
      [device, store],
    );
    if (revoked.rowCount === 0) throw failure(404, 'not_found', 'No such device');
    await client.query(
      'UPDATE identity.refresh_tokens SET revoked_at = now() WHERE device_id = $1 AND revoked_at IS NULL',
      [device],
    );
    return { revoked: true as const };
  }

  async listStaff(caller: Caller, storeId: unknown): Promise<{ staff: StaffMember[] }> {
    const store = await this.requireOwner(this.deps.pool, caller, storeId);
    return { staff: await this.staffOf(this.deps.pool, store) };
  }

  private async staffOf(db: Pool | PoolClient, store: string): Promise<StaffMember[]> {
    const rows = await db.query<{ user_id: string; role: StoreRole; phone_enc: Buffer; name_enc: Buffer | null }>(
      `SELECT m.user_id, m.role, u.phone_enc, p.name_enc
       FROM identity.memberships m
       JOIN identity.users u ON u.id = m.user_id
       LEFT JOIN identity.shopper_profiles p ON p.user_id = m.user_id
       WHERE m.org_type = 'store' AND m.org_id = $1 AND m.revoked_at IS NULL AND m.role <> 'owner'
       ORDER BY m.created_at`,
      [store],
    );
    return rows.rows.map((row) => ({
      userId: row.user_id,
      role: row.role,
      name: row.name_enc ? this.deps.cipher.decrypt(row.name_enc) : '',
      phone: maskPhone(this.deps.cipher.decrypt(row.phone_enc)),
    }));
  }

  async addStaff(client: PoolClient, caller: Caller, storeId: unknown, body: Record<string, unknown>) {
    const store = await this.requireOwner(client, caller, storeId);
    const { phone, name, role, pin } = body;
    if (typeof phone !== 'string' || !PHONE.test(phone)) {
      throw failure(400, 'invalid_phone', 'Give the phone as +234 and 10 digits');
    }
    if (typeof name !== 'string' || name.trim().length === 0 || name.length > 80) {
      throw failure(400, 'invalid_name', 'Give a name of up to 80 characters');
    }
    if (typeof role !== 'string' || !STAFF_ROLES.has(role)) {
      throw failure(400, 'invalid_role', 'Role is store_manager or cashier');
    }
    if (typeof pin !== 'string' || !PIN.test(pin)) {
      throw failure(400, 'invalid_pin', `The PIN is ${STAFF_PIN_DIGITS} digits`);
    }
    const lookup = this.deps.cipher.lookup(phone);
    const existing = await client.query<{ id: string; status: string }>(
      'SELECT id, status FROM identity.users WHERE phone_hash = $1 FOR UPDATE',
      [lookup],
    );
    let userId = existing.rows[0]?.id;
    if (existing.rows[0] && existing.rows[0].status !== 'active') {
      throw failure(409, 'account_closed', 'This phone’s account is closed');
    }
    if (!userId) {
      userId = (
        await client.query<{ id: string }>(
          'INSERT INTO identity.users (phone_hash, phone_enc) VALUES ($1, $2) RETURNING id',
          [lookup, this.deps.cipher.encrypt(phone)],
        )
      ).rows[0].id;
      await publishEvent(client, {
        schema: 'identity', aggregateType: 'user', aggregateId: userId,
        eventType: 'user.created', payload: { userId },
      });
    }
    const member = await client.query(
      `INSERT INTO identity.memberships (user_id, org_type, org_id, role, pin_hash)
       VALUES ($1, 'store', $2, $3, $4) ON CONFLICT DO NOTHING`,
      [userId, store, role, await hashPin(pin, this.deps.pepper)],
    );
    if (member.rowCount === 0) throw failure(409, 'already_staff', 'This phone already works at this shop');
    await client.query(
      `INSERT INTO identity.shopper_profiles (user_id, name_enc) VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId, this.deps.cipher.encrypt(name.trim())],
    );
    await publishEvent(client, {
      schema: 'identity', aggregateType: 'store_staff', aggregateId: store,
      eventType: 'staff.added', payload: { storeId: store, userId, role },
    });
    const staff = (await this.staffOf(client, store)).find((member) => member.userId === userId);
    return staff as StaffMember;
  }

  async setStaffPin(client: PoolClient, caller: Caller, storeId: unknown, userId: unknown, pin: unknown) {
    const store = await this.requireOwner(client, caller, storeId);
    const user = uuidOr404(userId, 'staff member');
    if (typeof pin !== 'string' || !PIN.test(pin)) {
      throw failure(400, 'invalid_pin', `The PIN is ${STAFF_PIN_DIGITS} digits`);
    }
    const updated = await client.query<{ id: string }>(
      `UPDATE identity.memberships SET pin_hash = $3
       WHERE user_id = $1 AND org_type = 'store' AND org_id = $2 AND revoked_at IS NULL AND role <> 'owner'
       RETURNING id`,
      [user, store, await hashPin(pin, this.deps.pepper)],
    );
    if (!updated.rows[0]) throw failure(404, 'not_found', 'No such staff member');
    await this.deps.redis.del(`identity:staff-pin:${updated.rows[0].id}`);
    return { pinSet: true as const };
  }

  // Ends the membership and every session it had at this store's devices.
  async removeStaff(client: PoolClient, caller: Caller, storeId: unknown, userId: unknown) {
    const store = await this.requireOwner(client, caller, storeId);
    const user = uuidOr404(userId, 'staff member');
    const removed = await client.query(
      `UPDATE identity.memberships SET revoked_at = now()
       WHERE user_id = $1 AND org_type = 'store' AND org_id = $2 AND revoked_at IS NULL AND role <> 'owner'`,
      [user, store],
    );
    if (removed.rowCount === 0) throw failure(404, 'not_found', 'No such staff member');
    await client.query(
      `UPDATE identity.refresh_tokens SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL
         AND device_id IN (SELECT id FROM identity.devices WHERE store_id = $2)`,
      [user, store],
    );
    await publishEvent(client, {
      schema: 'identity', aggregateType: 'store_staff', aggregateId: store,
      eventType: 'staff.removed', payload: { storeId: store, userId: user },
    });
    return { removed: true as const };
  }

  private async device(db: Pool | PoolClient, deviceId: unknown, secret: unknown): Promise<string> {
    if (typeof deviceId !== 'string' || !UUID.test(deviceId) || typeof secret !== 'string') {
      throw failure(401, 'unknown_device', 'This device is not registered to a shop');
    }
    const found = await db.query<{ store_id: string }>(
      `SELECT store_id FROM identity.devices
       WHERE id = $1 AND secret_hash = $2 AND trusted AND revoked_at IS NULL`,
      [deviceId, refreshTokenHash(secret)],
    );
    const store = found.rows[0]?.store_id;
    if (!store) throw failure(401, 'unknown_device', 'This device is not registered to a shop');
    return store;
  }

  // The names on the shop device's sign-in screen.
  async deviceStaff(deviceId: unknown, secret: unknown): Promise<{ storeId: string; staff: StaffMember[] }> {
    const store = await this.device(this.deps.pool, deviceId, secret);
    return { storeId: store, staff: await this.staffOf(this.deps.pool, store) };
  }

  async staffSignIn(client: PoolClient, body: Record<string, unknown>): Promise<Session> {
    const store = await this.device(client, body.deviceId, body.deviceSecret);
    const user = uuidOr404(body.userId, 'staff member');
    const member = await client.query<{ id: string; pin_hash: Buffer }>(
      `SELECT m.id, m.pin_hash FROM identity.memberships m
       JOIN identity.users u ON u.id = m.user_id AND u.status = 'active'
       WHERE m.user_id = $1 AND m.org_type = 'store' AND m.org_id = $2
         AND m.revoked_at IS NULL AND m.role <> 'owner'`,
      [user, store],
    );
    const row = member.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such staff member');
    const key = `identity:staff-pin:${row.id}`;
    const wrong = await this.deps.redis.eval(lockedScript, 1, key);
    if (typeof wrong === 'number' && wrong >= STAFF_PIN_MAX_ATTEMPTS) {
      throw failure(423, 'pin_locked', 'Too many wrong PINs; ask the owner or wait');
    }
    const pin = body.pin;
    if (typeof pin !== 'string' || !PIN.test(pin) || !(await pinMatches(pin, row.pin_hash, this.deps.pepper))) {
      const count = await this.deps.redis.eval(
        wrongPinScript, 1, key, STAFF_PIN_MAX_ATTEMPTS, STAFF_PIN_LOCK_MINUTES * 60,
      );
      if (typeof count === 'number' && count >= STAFF_PIN_MAX_ATTEMPTS) {
        throw failure(423, 'pin_locked', 'Too many wrong PINs; ask the owner or wait');
      }
      throw failure(400, 'wrong_pin', 'That PIN is not right');
    }
    await this.deps.redis.del(key);
    return this.deps.identity.startSession(client, user, {
      storeId: store,
      deviceId: String(body.deviceId),
    });
  }
}
