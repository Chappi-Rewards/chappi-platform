import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

// 4-digit PINs are few, so a PIN is keyed with the lookup key before scrypt: a copy of the
// database alone cannot be searched for PINs. Stored as version, salt, hash.
const VERSION = 1;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

function derive(pin: string, salt: Buffer, pepper: Buffer): Promise<Buffer> {
  const keyed = createHmac('sha256', pepper).update(pin).digest();
  return new Promise((resolve, reject) =>
    scrypt(keyed, salt, HASH_BYTES, { N: 16384, r: 8, p: 1 }, (error, hash) =>
      error ? reject(error) : resolve(hash),
    ),
  );
}

export async function hashPin(pin: string, pepper: Buffer): Promise<Buffer> {
  const salt = randomBytes(SALT_BYTES);
  return Buffer.concat([Buffer.from([VERSION]), salt, await derive(pin, salt, pepper)]);
}

export async function pinMatches(pin: string, stored: Buffer, pepper: Buffer): Promise<boolean> {
  if (stored.length !== 1 + SALT_BYTES + HASH_BYTES || stored[0] !== VERSION) return false;
  const salt = stored.subarray(1, 1 + SALT_BYTES);
  const hash = await derive(pin, salt, pepper);
  return timingSafeEqual(hash, stored.subarray(1 + SALT_BYTES));
}
