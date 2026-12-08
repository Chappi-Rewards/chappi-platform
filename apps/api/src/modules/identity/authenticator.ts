import { HttpException } from '@nestjs/common';
import type { Pool } from 'pg';
import type { Authenticator, Caller, GatewayRequest } from '../../gateway.js';
import type { FieldCipher } from './cipher.js';
import { rolesFor } from './roles.js';
import type { AccessTokens } from './tokens.js';
import type { WebTokens } from './web-tokens.js';

// Memberships whose holders must have passed the authenticator-app step (nfr.md, Security).
const NEEDS_MFA = (orgType: string, role: string) =>
  orgType === 'chappi' || (orgType === 'brand' && role === 'brand_admin');
const PHONE = /^\+234[0-9]{10}$/;

export interface WebSignIn {
  tokens: WebTokens;
  pool: Pool;
  cipher: FieldCipher;
}

// The gateway's verified identity: an Identity access token (phone sign-in), or a Keycloak
// token for web users when Keycloak is configured.
export class TokenAuthenticator implements Authenticator {
  constructor(
    private readonly tokens: AccessTokens,
    private readonly web?: WebSignIn,
  ) {}

  async authenticate(request: GatewayRequest): Promise<Caller | null> {
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    const token = header.slice('Bearer '.length).trim();
    if (token.startsWith('v1.') || !this.web) {
      const claims = this.tokens.verify(token);
      if (!claims) return null;
      return claims.store
        ? { id: claims.sub, roles: claims.roles, storeId: claims.store }
        : { id: claims.sub, roles: claims.roles };
    }
    return this.webCaller(this.web, token);
  }

  // A web login is tied to the person's Chappi account once, by the phone Keycloak holds for
  // them. Roles come from their memberships; a web session is never a shopper.
  private async webCaller(web: WebSignIn, token: string): Promise<Caller | null> {
    const claims = await web.tokens.verify(token);
    if (!claims) return null;
    let found = await web.pool.query<{ id: string }>(
      `SELECT id FROM identity.users WHERE keycloak_subject = $1 AND status = 'active'`,
      [claims.sub],
    );
    if (!found.rows[0] && claims.phone && PHONE.test(claims.phone)) {
      found = await web.pool.query<{ id: string }>(
        `UPDATE identity.users SET keycloak_subject = $1
         WHERE phone_hash = $2 AND keycloak_subject IS NULL AND status = 'active' RETURNING id`,
        [claims.sub, web.cipher.lookup(claims.phone)],
      );
    }
    const userId = found.rows[0]?.id;
    if (!userId) throw new HttpException({ error: 'not_linked', message: 'This login has no Chappi account' }, 401);
    const memberships = await web.pool.query<{ org_type: string; role: string }>(
      'SELECT org_type, role FROM identity.memberships WHERE user_id = $1 AND revoked_at IS NULL',
      [userId],
    );
    if (claims.acr !== 'mfa' && memberships.rows.some((m) => NEEDS_MFA(m.org_type, m.role))) {
      throw new HttpException({ error: 'mfa_required', message: 'Sign in again with your authenticator code' }, 401);
    }
    return { id: userId, roles: rolesFor(false, memberships.rows) };
  }
}
