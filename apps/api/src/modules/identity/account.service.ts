import type { Pool, PoolClient } from 'pg';
import {
  TRANSACTION_PIN_DIGITS,
  TRANSACTION_PIN_LOCK_MINUTES,
  TRANSACTION_PIN_MAX_ATTEMPTS,
} from '../../../../../packages/config/params.js';
import { publishEvent } from '../../events.js';
import type { FieldCipher } from './cipher.js';
import { failure, type IdentityService, type Me } from './identity.service.js';
import { hashPin, pinMatches } from './pins.js';

const PIN = new RegExp(`^[0-9]{${TRANSACTION_PIN_DIGITS}}$`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CONSENT_PURPOSES = ['terms', 'privacy', 'campaign_data', 'marketing', 'credit_data_share'] as const;
const SOURCES = new Set(['shopper_app', 'merchant_app', 'web', 'ussd']);

export interface PinState {
  pinSet: boolean;
  fingerprintEnabled: boolean;
  lockedUntil: string | null;
}

export interface Consent {
  purpose: string;
  granted: boolean;
  policyVersion: string;
  recordedAt: string;
}

export interface DataRequest {
  id: string;
  shopperId: string;
  kind: 'access' | 'deletion';
  status: 'received' | 'completed';
  requestedAt: string;
  completedAt: string | null;
  note: string | null;
}

// How a shopper approves spending points: the 4-digit PIN, or fingerprint once switched on.
export type Approval = { method: 'pin'; pin?: unknown } | { method: 'fingerprint' };

interface PinRow {
  pin_hash: Buffer;
  biometric_enabled: boolean;
  locked_until: Date | null;
  locked: boolean;
}

export interface AccountDependencies {
  pool: Pool;
  cipher: FieldCipher;
  pepper: Buffer;
  identity: IdentityService;
}

// The shopper's own account: profile, transaction PIN, consent and data requests.
export class AccountService {
  constructor(private readonly deps: AccountDependencies) {}

  async setProfile(client: PoolClient, userId: string, body: Record<string, unknown>): Promise<Me> {
    const { name, homeAreaId } = body;
    if (typeof name !== 'string' || name.trim().length === 0 || name.length > 80) {
      throw failure(400, 'invalid_name', 'Give a name of up to 80 characters');
    }
    let area: string | null = null;
    if (homeAreaId !== undefined && homeAreaId !== null) {
      const known =
        typeof homeAreaId === 'string' && UUID.test(homeAreaId)
          ? await client.query('SELECT 1 FROM reference.areas WHERE id = $1', [homeAreaId])
          : { rowCount: 0 };
      if (!known.rowCount) throw failure(400, 'unknown_area', 'No such area');
      area = homeAreaId as string;
    }
    await client.query(
      `INSERT INTO identity.shopper_profiles (user_id, name_enc, home_area_id) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET name_enc = EXCLUDED.name_enc, home_area_id = EXCLUDED.home_area_id`,
      [userId, this.deps.cipher.encrypt(name.trim()), area],
    );
    return this.deps.identity.me(client, userId);
  }

  private async pinRow(db: Pool | PoolClient, userId: string): Promise<PinRow | undefined> {
    const found = await db.query<PinRow>(
      `SELECT pin_hash, biometric_enabled, locked_until, coalesce(locked_until > now(), false) AS locked
       FROM identity.transaction_pins WHERE user_id = $1`,
      [userId],
    );
    return found.rows[0];
  }

  async pinState(userId: string): Promise<PinState> {
    return this.stateOf(await this.pinRow(this.deps.pool, userId));
  }

  private stateOf(row: PinRow | undefined): PinState {
    return {
      pinSet: Boolean(row),
      fingerprintEnabled: row?.biometric_enabled ?? false,
      lockedUntil: row?.locked && row.locked_until ? row.locked_until.toISOString() : null,
    };
  }

  // Checks a PIN against the stored one. A wrong PIN is counted outside the request's
  // transaction, so the count stands when the request fails; the fifth locks the PIN.
  private async checkPin(row: PinRow, userId: string, pin: unknown): Promise<void> {
    if (row.locked) throw failure(423, 'pin_locked', 'Too many wrong PINs; try again later');
    if (typeof pin === 'string' && PIN.test(pin) && (await pinMatches(pin, row.pin_hash, this.deps.pepper))) {
      await this.deps.pool.query(
        'UPDATE identity.transaction_pins SET failed_attempts = 0, locked_until = NULL WHERE user_id = $1 AND failed_attempts > 0',
        [userId],
      );
      return;
    }
    const counted = await this.deps.pool.query<{ failed_attempts: number }>(
      `UPDATE identity.transaction_pins
       SET failed_attempts = CASE WHEN failed_attempts + 1 >= $2 THEN 0 ELSE failed_attempts + 1 END,
           locked_until = CASE WHEN failed_attempts + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
       WHERE user_id = $1 RETURNING failed_attempts`,
      [userId, TRANSACTION_PIN_MAX_ATTEMPTS, TRANSACTION_PIN_LOCK_MINUTES],
    );
    if (counted.rows[0]?.failed_attempts === 0) {
      throw failure(423, 'pin_locked', 'Too many wrong PINs; try again later');
    }
    throw failure(400, 'wrong_pin', 'That PIN is not right');
  }

  // Sets the first PIN, or changes it when the current PIN is given.
  async setPin(client: PoolClient, userId: string, body: Record<string, unknown>): Promise<PinState> {
    const { pin, currentPin } = body;
    if (typeof pin !== 'string' || !PIN.test(pin)) {
      throw failure(400, 'invalid_pin', `The PIN is ${TRANSACTION_PIN_DIGITS} digits`);
    }
    const row = await this.pinRow(client, userId);
    if (row) await this.checkPin(row, userId, currentPin);
    await client.query(
      `INSERT INTO identity.transaction_pins (user_id, pin_hash) VALUES ($1, $2)
       ON CONFLICT (user_id) DO UPDATE SET pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, locked_until = NULL`,
      [userId, await hashPin(pin, this.deps.pepper)],
    );
    return this.stateOf(await this.pinRow(client, userId));
  }

  // Switching fingerprint on needs the PIN; switching it off does not.
  async setFingerprint(client: PoolClient, userId: string, body: Record<string, unknown>): Promise<PinState> {
    if (typeof body.enabled !== 'boolean') throw failure(400, 'invalid_setting', 'Say enabled true or false');
    const row = await this.pinRow(client, userId);
    if (!row) throw failure(409, 'no_pin', 'Set a transaction PIN first');
    if (body.enabled) await this.checkPin(row, userId, body.pin);
    await client.query('UPDATE identity.transaction_pins SET biometric_enabled = $2 WHERE user_id = $1', [
      userId,
      body.enabled,
    ]);
    return this.stateOf(await this.pinRow(client, userId));
  }

  // For the modules that spend points (Verification, Orders, Bills): refuses unless the
  // shopper approved with the right PIN, or with fingerprint after switching it on.
  async approveSpending(db: Pool | PoolClient, userId: string, approval: Approval | undefined): Promise<void> {
    const row = await this.pinRow(db, userId);
    if (!row) throw failure(409, 'no_pin', 'Set a transaction PIN first');
    if (approval?.method === 'fingerprint') {
      if (row.locked) throw failure(423, 'pin_locked', 'Too many wrong PINs; try again later');
      if (!row.biometric_enabled) throw failure(400, 'fingerprint_off', 'Fingerprint approval is off');
      return;
    }
    if (approval?.method !== 'pin') throw failure(400, 'approval_needed', 'Approve with the PIN or fingerprint');
    await this.checkPin(row, userId, approval.pin);
  }

  async consents(userId: string): Promise<{ items: Consent[] }> {
    const rows = await this.deps.pool.query<{ purpose: string; granted: boolean; policy_version: string; recorded_at: Date }>(
      `SELECT purpose, granted, policy_version, recorded_at FROM identity.current_consents
       WHERE user_id = $1 ORDER BY purpose`,
      [userId],
    );
    return {
      items: rows.rows.map((row) => ({
        purpose: row.purpose,
        granted: row.granted,
        policyVersion: row.policy_version,
        recordedAt: row.recorded_at.toISOString(),
      })),
    };
  }

  // Consent is a history: each change is a new record, and consent.changed tells other modules.
  async recordConsent(client: PoolClient, userId: string, body: Record<string, unknown>): Promise<Consent> {
    const { purpose, granted, policyVersion, source } = body;
    if (typeof purpose !== 'string' || !(CONSENT_PURPOSES as readonly string[]).includes(purpose)) {
      throw failure(400, 'invalid_purpose', `Purpose is one of ${CONSENT_PURPOSES.join(', ')}`);
    }
    if (typeof granted !== 'boolean') throw failure(400, 'invalid_consent', 'Say granted true or false');
    if (typeof policyVersion !== 'string' || policyVersion.length < 1 || policyVersion.length > 40) {
      throw failure(400, 'invalid_policy_version', 'Give the policy version the person saw');
    }
    if (typeof source !== 'string' || !SOURCES.has(source)) {
      throw failure(400, 'invalid_source', 'Source is shopper_app, merchant_app, web or ussd');
    }
    const saved = await client.query<{ recorded_at: Date }>(
      `INSERT INTO identity.consents (user_id, purpose, granted, policy_version, source)
       VALUES ($1, $2, $3, $4, $5) RETURNING recorded_at`,
      [userId, purpose, granted, policyVersion, source],
    );
    await publishEvent(client, {
      schema: 'identity', aggregateType: 'user', aggregateId: userId,
      eventType: 'consent.changed', payload: { userId, purpose, granted, policyVersion },
    });
    return { purpose, granted, policyVersion, recordedAt: saved.rows[0].recorded_at.toISOString() };
  }

  // A copy of the person's data, or its deletion; ops complete it within the NDPA period.
  async requestData(client: PoolClient, userId: string, kind: unknown): Promise<DataRequest> {
    if (kind !== 'access' && kind !== 'deletion') throw failure(400, 'invalid_kind', 'Ask for access or deletion');
    const saved = await client.query<{ id: string; requested_at: Date }>(
      `INSERT INTO identity.deletion_requests (user_id, kind) VALUES ($1, $2)
       ON CONFLICT (user_id, kind) WHERE status IN ('received', 'in_progress') DO NOTHING
       RETURNING id, requested_at`,
      [userId, kind],
    );
    const row = saved.rows[0];
    if (!row) throw failure(409, 'already_requested', 'This request is already being handled');
    if (kind === 'deletion') {
      await publishEvent(client, {
        schema: 'identity', aggregateType: 'user', aggregateId: userId,
        eventType: 'user.deletion_requested', payload: { userId, requestId: row.id },
      });
    }
    return {
      id: row.id, shopperId: userId, kind, status: 'received',
      requestedAt: row.requested_at.toISOString(), completedAt: null, note: null,
    };
  }

  // Ops: open requests first, then the last month's completed ones.
  async dataRequests(db: Pool | PoolClient): Promise<{ items: DataRequest[] }> {
    const found = await db.query<{ id: string; user_id: string; kind: 'access' | 'deletion'; status: string; requested_at: Date; completed_at: Date | null; note: string | null }>(
      `SELECT id, user_id, kind, status, requested_at, completed_at, note FROM identity.deletion_requests
       WHERE status IN ('received', 'in_progress') OR completed_at > now() - interval '30 days'
       ORDER BY (status = 'completed'), requested_at`,
    );
    return { items: found.rows.map((r) => this.requestView(r)) };
  }

  async completeDataRequest(client: PoolClient, requestId: string, note: string): Promise<DataRequest> {
    const found = await client.query<{ id: string; user_id: string; kind: 'access' | 'deletion'; status: string; requested_at: Date; completed_at: Date | null; note: string | null }>(
      `SELECT id, user_id, kind, status, requested_at, completed_at, note FROM identity.deletion_requests WHERE id = $1 FOR UPDATE`,
      [requestId],
    );
    const row = found.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such request');
    if (row.status === 'completed') throw failure(409, 'already_completed', 'This request is complete');
    const done = await client.query<{ completed_at: Date }>(
      `UPDATE identity.deletion_requests SET status = 'completed', completed_at = now(), note = $2 WHERE id = $1 RETURNING completed_at`,
      [requestId, note],
    );
    await publishEvent(client, {
      schema: 'identity', aggregateType: 'user', aggregateId: row.user_id,
      eventType: 'data_request.completed', payload: { userId: row.user_id, requestId, kind: row.kind },
    });
    return this.requestView({ ...row, status: 'completed', completed_at: done.rows[0].completed_at, note });
  }

  private requestView(r: { id: string; user_id: string; kind: 'access' | 'deletion'; status: string; requested_at: Date; completed_at: Date | null; note: string | null }): DataRequest {
    return {
      id: r.id,
      shopperId: r.user_id,
      kind: r.kind,
      status: r.status === 'completed' ? 'completed' : 'received',
      requestedAt: r.requested_at.toISOString(),
      completedAt: r.completed_at?.toISOString() ?? null,
      note: r.note,
    };
  }
}
