import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  HttpException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import {
  RATE_LIMIT_ANONYMOUS_PER_MINUTE,
  RATE_LIMIT_SIGNED_IN_PER_MINUTE,
  RATE_LIMIT_WINDOW_SECONDS,
} from '../../../packages/config/params.js';

export interface Caller {
  id: string;
  roles: string[];
  // Set for shop staff signed in with a PIN: the one store the session may act for.
  storeId?: string;
}

export interface GatewayRequest {
  method: string;
  originalUrl: string;
  ip: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  caller?: Caller;
  // Set for a PartnerCallback() route: its idempotency key comes from the body.
  partnerCallback?: boolean;
  // Set only for a write to a PublicWrite() route by someone not signed in, such as asking
  // for a sign-in code; it scopes the Idempotency-Key to the network address.
  anonymousId?: string;
}

export interface GatewayResponse {
  statusCode: number;
  setHeader(name: string, value: string): void;
  status(code: number): GatewayResponse;
}

export interface Authenticator {
  authenticate(request: GatewayRequest): Promise<Caller | null>;
}

export interface RateStore {
  eval(script: string, numberOfKeys: number, key: string, window: number): Promise<unknown>;
}

export const Public = () => SetMetadata('gateway:public', true);
export const Roles = (...roles: string[]) => SetMetadata('gateway:roles', roles);
// A write that someone not signed in may make: only sign-in itself.
export const PublicWrite = () => SetMetadata('gateway:public-write', true);
// A partner's signed callback (a bank's transfer notice). No user signs in; the module checks the
// partner's signature, and a repeated delivery is the same request, keyed by its body.
export const PartnerCallback = () => SetMetadata('gateway:partner-callback', true);

// A stable UUID for an anonymous network address, so its writes have an idempotency scope.
export function anonymousCallerId(ip: string): string {
  const hex = createHash('sha256').update(`anonymous:${ip}`).digest('hex');
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

// T03 replaces this with verified identity; headers are never trusted here.
export class PendingAuthenticator implements Authenticator {
  async authenticate(): Promise<null> {
    return null;
  }
}

const incrementWindow = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
`;

@Injectable()
export class GatewayGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RateStore,
    private readonly authenticator: Authenticator,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GatewayRequest>();
    const response = context.switchToHttp().getResponse<GatewayResponse>();
    const caller = await this.authenticator.authenticate(request);
    if (caller) request.caller = caller;
    else delete request.caller;
    delete request.anonymousId;

    const identity = caller ? `user:${caller.id}` : `ip:${request.ip}`;
    if (!caller && !request.ip) throw new Error('Client network address is unavailable');
    const key = `gateway:rate:${createHash('sha256').update(identity).digest('hex')}`;
    const result = await this.redis.eval(incrementWindow, 1, key, RATE_LIMIT_WINDOW_SECONDS);
    if (!Array.isArray(result) || result.length !== 2) throw new Error('Invalid Redis rate response');
    const [count, ttl] = result;
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(ttl) || ttl < 0) {
      throw new Error('Invalid Redis rate counter');
    }
    const limit = caller ? RATE_LIMIT_SIGNED_IN_PER_MINUTE : RATE_LIMIT_ANONYMOUS_PER_MINUTE;
    if (count > limit) {
      response.setHeader('Retry-After', String(Math.max(1, ttl)));
      throw new HttpException('Rate limit exceeded', 429);
    }

    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean>('gateway:public', targets) ?? false;
    const publicWrite =
      this.reflector.getAllAndOverride<boolean>('gateway:public-write', targets) ?? false;
    const roles = this.reflector.getAllAndOverride<string[]>('gateway:roles', targets) ?? [];
    if (!caller && publicWrite && roles.length === 0) {
      request.anonymousId = anonymousCallerId(request.ip);
      return true;
    }
    const partnerCallback =
      this.reflector.getAllAndOverride<boolean>('gateway:partner-callback', targets) ?? false;
    if (partnerCallback && roles.length === 0) {
      request.anonymousId = anonymousCallerId(`partner:${request.originalUrl}`);
      request.partnerCallback = true;
      return true;
    }
    if (!caller && (!isPublic || roles.length > 0)) throw new UnauthorizedException();
    if (roles.length > 0 && !roles.some((role) => caller?.roles.includes(role))) {
      throw new ForbiddenException();
    }
    return true;
  }
}
