import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isIP } from 'node:net';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { GatewayGuard, PendingAuthenticator, type Authenticator } from './gateway.js';
import { IdempotencyInterceptor } from './idempotency.js';

@Module({})
export class AppModule {}

// The application with each service module's controllers, as wired at startup.
export function appModule(imports: DynamicModule[]): DynamicModule {
  return { module: AppModule, imports };
}

export function trustedProxyCidrs(value: string | undefined): string[] {
  if (value === undefined) return [];
  return value.split(',').map((item) => {
    const cidr = item.trim();
    const parts = cidr.split('/');
    const version = isIP(parts[0]);
    const prefix = parts[1];
    if (
      !version ||
      parts.length > 2 ||
      (prefix !== undefined &&
        (!/^\d+$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)))
    ) {
      throw new Error('TRUSTED_PROXY_CIDRS must contain valid IP addresses or CIDRs');
    }
    return cidr;
  });
}

export function configureGateway(
  app: INestApplication,
  pool: Pool,
  redis: Redis,
  authenticator: Authenticator = new PendingAuthenticator(),
  proxyCidrs?: string,
): IdempotencyInterceptor {
  const express: { set(name: string, value: string[]): void } = app.getHttpAdapter().getInstance();
  express.set('trust proxy', trustedProxyCidrs(proxyCidrs));
  const interceptor = new IdempotencyInterceptor(pool);
  app.useGlobalGuards(new GatewayGuard(app.get(Reflector), redis, authenticator));
  app.useGlobalInterceptors(interceptor);
  return interceptor;
}
