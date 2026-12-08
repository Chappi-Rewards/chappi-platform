import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Field-level encryption for phone numbers and names (docs/spec/nfr.md, Privacy). AES-256-GCM
// with a random nonce; the first byte names the key version so keys can be rotated later.
// Lookups use an HMAC of the value under a separate key, never the value itself.
const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface IdentityKeys {
  field: Buffer;
  lookup: Buffer;
  token: Buffer;
}

export function keysFrom(env: Record<string, string | undefined>): IdentityKeys {
  const read = (name: string): Buffer => {
    const value = env[name];
    const key = value ? Buffer.from(value, 'base64') : Buffer.alloc(0);
    if (key.length !== 32) throw new Error(`${name} must be 32 random bytes, base64 encoded`);
    return key;
  };
  return {
    field: read('IDENTITY_FIELD_KEY'),
    lookup: read('IDENTITY_LOOKUP_KEY'),
    token: read('IDENTITY_TOKEN_KEY'),
  };
}

export class FieldCipher {
  constructor(private readonly keys: Pick<IdentityKeys, 'field' | 'lookup'>) {}

  encrypt(plain: string): Buffer {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.keys.field, nonce);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), body]);
  }

  decrypt(sealed: Buffer): string {
    if (sealed.length < 1 + NONCE_BYTES + TAG_BYTES || sealed[0] !== VERSION) {
      throw new Error('Unknown field encryption version');
    }
    const nonce = sealed.subarray(1, 1 + NONCE_BYTES);
    const tag = sealed.subarray(1 + NONCE_BYTES, 1 + NONCE_BYTES + TAG_BYTES);
    const decipher = createDecipheriv('aes-256-gcm', this.keys.field, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(sealed.subarray(1 + NONCE_BYTES + TAG_BYTES)),
      decipher.final(),
    ]).toString('utf8');
  }

  lookup(value: string): Buffer {
    return createHmac('sha256', this.keys.lookup).update(value).digest();
  }

  matches(value: string, expected: Buffer): boolean {
    const actual = this.lookup(value);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }
}
