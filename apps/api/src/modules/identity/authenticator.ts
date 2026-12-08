import type { Authenticator, Caller, GatewayRequest } from '../../gateway.js';
import type { AccessTokens } from './tokens.js';

// The gateway's verified identity: a Bearer access token signed by Identity.
export class TokenAuthenticator implements Authenticator {
  constructor(private readonly tokens: AccessTokens) {}

  async authenticate(request: GatewayRequest): Promise<Caller | null> {
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return null;
    const claims = this.tokens.verify(header.slice('Bearer '.length).trim());
    if (!claims) return null;
    return claims.store
      ? { id: claims.sub, roles: claims.roles, storeId: claims.store }
      : { id: claims.sub, roles: claims.roles };
  }
}
