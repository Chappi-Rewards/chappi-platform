import {
  TRANSACTION_PIN_LOCK_MINUTES,
  TRANSACTION_PIN_MAX_ATTEMPTS,
} from '../../../config/params.js';
import type { Seed } from './fixtures.js';
import {
  error,
  ok,
  type Context,
  type Handler,
  type Reply,
  type S,
} from './reply.js';
import { publicMe } from './router.js';

// The sample shopper's own account in the mock: profile, transaction PIN (SAMPLE_SHOPPER_PIN to
// start), fingerprint switch and consent history, kept beside the seed of each mock instance.
interface Account {
  fingerprint: boolean;
  consents: S['Consent'][];
}

const accounts = new WeakMap<Seed, Account>();
const MINUTE_MS = 60_000;
const PURPOSES = [
  'terms',
  'privacy',
  'campaign_data',
  'marketing',
  'credit_data_share',
];

function account(state: Seed): Account {
  let found = accounts.get(state);
  if (!found) {
    found = { fingerprint: false, consents: [] };
    accounts.set(state, found);
  }
  return found;
}

const shopperOnly = (ctx: Context): Reply | null =>
  ctx.user === 'shopper'
    ? null
    : error(403, 'forbidden', 'Only a shopper has this');

function pinState(ctx: Context): S['PinState'] {
  const { lockedUntil } = ctx.state.shopper;
  return {
    pinSet: true,
    fingerprintEnabled: account(ctx.state).fingerprint,
    lockedUntil:
      lockedUntil > ctx.now.getTime()
        ? new Date(lockedUntil).toISOString()
        : null,
  };
}

function checkPin(ctx: Context, pin: unknown): Reply | null {
  const shopper = ctx.state.shopper;
  if (shopper.lockedUntil > ctx.now.getTime())
    return error(423, 'pin_locked', 'Too many wrong PINs');
  if (pin === shopper.pin) {
    shopper.failedPins = 0;
    return null;
  }
  shopper.failedPins += 1;
  if (shopper.failedPins >= TRANSACTION_PIN_MAX_ATTEMPTS) {
    shopper.failedPins = 0;
    shopper.lockedUntil =
      ctx.now.getTime() + TRANSACTION_PIN_LOCK_MINUTES * MINUTE_MS;
    return error(423, 'pin_locked', 'Too many wrong PINs');
  }
  return error(400, 'wrong_pin', 'That PIN is not right');
}

export const accountHandlers: Record<string, Handler> = {
  // Every signed-in user can register; the mock keeps nothing.
  setMyPushToken: (ctx) => {
    const input = (ctx.body ?? {}) as Partial<S['PushTokenRegistration']>;
    if (typeof input.token !== 'string' || input.token.length < 10)
      return error(400, 'invalid_token', 'Give the push token the phone gave');
    if (input.platform !== 'android' && input.platform !== 'ios')
      return error(400, 'invalid_platform', 'Platform is android or ios');
    if (
      input.app !== 'shopper' &&
      input.app !== 'merchant' &&
      input.app !== 'field'
    )
      return error(400, 'invalid_app', 'App is shopper, merchant or field');
    return ok({ deviceId: 'device-push-1' });
  },

  setMyProfile: (ctx) => {
    const denied = shopperOnly(ctx);
    if (denied) return denied;
    const input = (ctx.body ?? {}) as Partial<S['ProfileUpdate']>;
    if (
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      input.name.length > 80
    )
      return error(400, 'invalid_name', 'Give a name of up to 80 characters');
    ctx.state.shopper.name = input.name.trim();
    ctx.state.shopper.homeAreaId = input.homeAreaId ?? null;
    return ok(publicMe(ctx.state.shopper));
  },

  getMyPinState: (ctx) => shopperOnly(ctx) ?? ok(pinState(ctx)),

  setMyTransactionPin: (ctx) => {
    const denied = shopperOnly(ctx);
    if (denied) return denied;
    const input = (ctx.body ?? {}) as Partial<S['TransactionPinUpdate']>;
    if (typeof input.pin !== 'string' || !/^[0-9]{4}$/.test(input.pin))
      return error(400, 'invalid_pin', 'The PIN is 4 digits');
    const wrong = checkPin(ctx, input.currentPin);
    if (wrong) return wrong;
    ctx.state.shopper.pin = input.pin;
    return ok(pinState(ctx));
  },

  setMyFingerprint: (ctx) => {
    const denied = shopperOnly(ctx);
    if (denied) return denied;
    const input = (ctx.body ?? {}) as Partial<S['FingerprintUpdate']>;
    if (typeof input.enabled !== 'boolean')
      return error(400, 'invalid_setting', 'Say enabled true or false');
    if (input.enabled) {
      const wrong = checkPin(ctx, input.pin);
      if (wrong) return wrong;
    }
    account(ctx.state).fingerprint = input.enabled;
    return ok(pinState(ctx));
  },

  listMyConsents: (ctx) => {
    const denied = shopperOnly(ctx);
    if (denied) return denied;
    const latest = new Map<string, S['Consent']>();
    for (const consent of account(ctx.state).consents)
      latest.set(consent.purpose, consent);
    return ok({
      items: [...latest.values()].sort((a, b) =>
        a.purpose.localeCompare(b.purpose),
      ),
    });
  },

  recordMyConsent: (ctx) => {
    const denied = shopperOnly(ctx);
    if (denied) return denied;
    const input = (ctx.body ?? {}) as Partial<S['ConsentChoice']>;
    if (typeof input.purpose !== 'string' || !PURPOSES.includes(input.purpose))
      return error(
        400,
        'invalid_purpose',
        `Purpose is one of ${PURPOSES.join(', ')}`,
      );
    if (typeof input.granted !== 'boolean')
      return error(400, 'invalid_consent', 'Say granted true or false');
    if (typeof input.policyVersion !== 'string' || !input.policyVersion)
      return error(
        400,
        'invalid_policy_version',
        'Give the policy version the person saw',
      );
    const consent: S['Consent'] = {
      purpose: input.purpose,
      granted: input.granted,
      policyVersion: input.policyVersion,
      recordedAt: ctx.now.toISOString(),
    };
    account(ctx.state).consents.push(consent);
    return ok(consent, 201);
  },
};
