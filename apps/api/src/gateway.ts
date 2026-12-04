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
}

export interface GatewayRequest {
  method: string;
  originalUrl: string;
  ip: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
  caller?: Caller;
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
    const roles = this.reflector.getAllAndOverride<string[]>('gateway:roles', targets) ?? [];
    if (!caller && (!isPublic || roles.length > 0)) throw new UnauthorizedException();
    if (roles.length > 0 && !roles.some((role) => caller?.roles.includes(role))) {
      throw new ForbiddenException();
    }
    return true;
  }
}
