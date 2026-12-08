import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import {
  WEB_SIGNING_KEYS_CACHE_SECONDS,
  WEB_SIGNING_KEYS_MIN_REFETCH_SECONDS,
} from '../../../../../packages/config/params.js';

// Web users (ops console, Brand Hub, supplier portal) sign in through Keycloak, which signs
// its tokens with RS256. Identity checks them here against Keycloak's published keys.
export interface WebClaims {
  sub: string;
  azp: string;
  acr: string | null;
  phone: string | null;
  exp: number;
}

// Where Keycloak's public keys come from. The live source reads the realm's certs endpoint;
// tests pass their own keys.
export interface SigningKeySource {
  keys(): Promise<(JsonWebKey & { kid?: string })[]>;
}

export class KeycloakKeySource implements SigningKeySource {
  constructor(private readonly issuer: string) {}

  async keys(): Promise<(JsonWebKey & { kid?: string })[]> {
    const response = await fetch(`${this.issuer}/protocol/openid-connect/certs`);
    if (!response.ok) throw new Error(`Keycloak keys answered ${response.status}`);
    const body = (await response.json()) as { keys?: (JsonWebKey & { kid?: string; use?: string })[] };
    return (body.keys ?? []).filter((key) => key.kty === 'RSA' && key.use !== 'enc');
  }
}

export class WebTokens {
  private cache = new Map<string, ReturnType<typeof createPublicKey>>();
  private fetchedAt = -Infinity;

  constructor(
    private readonly source: SigningKeySource,
    private readonly issuer: string,
    private readonly clients: Set<string>,
    private readonly now: () => number = Date.now,
  ) {}

  private async key(kid: string) {
    const age = (this.now() - this.fetchedAt) / 1000;
    const stale = age > WEB_SIGNING_KEYS_CACHE_SECONDS;
    if (stale || (!this.cache.has(kid) && age > WEB_SIGNING_KEYS_MIN_REFETCH_SECONDS)) {
      const keys = await this.source.keys();
      this.cache = new Map(
        keys.filter((key) => key.kid).map((key) => [key.kid as string, createPublicKey({ key, format: 'jwk' })]),
      );
      this.fetchedAt = this.now();
    }
    return this.cache.get(kid);
  }

  async verify(token: string): Promise<WebClaims | null> {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const decode = (part: string): Record<string, unknown> | null => {
      try {
        const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
        return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    };
    const header = decode(parts[0]);
    const claims = decode(parts[1]);
    if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = await this.key(header.kid);
    if (!key) return null;
    const signed = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!signed) return null;
    const seconds = Math.floor(this.now() / 1000);
    if (
      claims.iss !== this.issuer ||
      typeof claims.sub !== 'string' ||
      typeof claims.azp !== 'string' ||
      !this.clients.has(claims.azp) ||
      typeof claims.exp !== 'number' ||
      claims.exp <= seconds ||
      (typeof claims.nbf === 'number' && claims.nbf > seconds) ||
      (claims.typ !== undefined && claims.typ !== 'Bearer')
    ) {
      return null;
    }
    return {
      sub: claims.sub,
      azp: claims.azp,
      acr: typeof claims.acr === 'string' ? claims.acr : null,
      phone: typeof claims.phone_number === 'string' ? claims.phone_number : null,
      exp: claims.exp,
    };
  }
}
