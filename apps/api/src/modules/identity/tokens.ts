import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { ACCESS_TOKEN_MINUTES } from '../../../../../packages/config/params.js';

// Access tokens are short-lived and signed, so the gateway checks them without a database call:
// "v1.<payload>.<signature>", HMAC-SHA256 over the payload. A role change reaches the token at
// the next refresh, within ACCESS_TOKEN_MINUTES. Refresh tokens are random and stored hashed.
export interface AccessClaims {
  sub: string;
  roles: string[];
  exp: number;
  store?: string;
}

const PREFIX = 'v1';

export class AccessTokens {
  constructor(
    private readonly key: Buffer,
    private readonly now: () => number = Date.now,
  ) {}

  issue(userId: string, roles: string[], store?: string): { token: string; expiresIn: number } {
    const expiresIn = ACCESS_TOKEN_MINUTES * 60;
    const claims: AccessClaims = {
      sub: userId,
      roles,
      exp: Math.floor(this.now() / 1000) + expiresIn,
      ...(store ? { store } : {}),
    };
    const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { token: `${PREFIX}.${payload}.${this.sign(payload)}`, expiresIn };
  }

  verify(token: string): AccessClaims | null {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== PREFIX) return null;
    const expected = Buffer.from(this.sign(parts[1]));
    const given = Buffer.from(parts[2]);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    let claims: unknown;
    try {
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!isClaims(claims) || claims.exp <= Math.floor(this.now() / 1000)) return null;
    return claims;
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.key).update(`${PREFIX}.${payload}`).digest('base64url');
  }
}

function isClaims(value: unknown): value is AccessClaims {
  if (typeof value !== 'object' || value === null) return false;
  const claims = value as Record<string, unknown>;
  return (
    typeof claims.sub === 'string' &&
    Array.isArray(claims.roles) &&
    claims.roles.every((role) => typeof role === 'string') &&
    typeof claims.exp === 'number' &&
    (claims.store === undefined || typeof claims.store === 'string')
  );
}

export function newRefreshToken(): { token: string; hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: refreshTokenHash(token) };
}

export function refreshTokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
