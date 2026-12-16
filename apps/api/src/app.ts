import {
  Module,
  type DynamicModule,
  type INestApplication,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isIP } from 'node:net';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import {
  GatewayGuard,
  PendingAuthenticator,
  type Authenticator,
} from './gateway.js';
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
      throw new Error(
        'TRUSTED_PROXY_CIDRS must contain valid IP addresses or CIDRs',
      );
    }
    return cidr;
  });
}

// The web addresses whose pages may call the API from a browser: the shopper web app at
// chappi.store/app (WEB_APP_ORIGINS, comma-separated). None by default; tokens travel in the
// Authorization header, never cookies, so no credentials are allowed across sites.
export function allowedWebOrigins(value: string | undefined): string[] {
  const origins = (value ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(
        `WEB_APP_ORIGINS has an entry that is not an address: ${origin}`,
      );
    }
    const local =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.origin !== origin || (parsed.protocol !== 'https:' && !local)) {
      throw new Error(
        `WEB_APP_ORIGINS takes https origins only, with no path: ${origin}`,
      );
    }
  }
  return origins;
}

export function configureGateway(
  app: INestApplication,
  pool: Pool,
  redis: Redis,
  authenticator: Authenticator = new PendingAuthenticator(),
  proxyCidrs?: string,
  webOrigins?: string,
): IdempotencyInterceptor {
  const express: { set(name: string, value: string[]): void } = app
    .getHttpAdapter()
    .getInstance();
  express.set('trust proxy', trustedProxyCidrs(proxyCidrs));
  const origins = allowedWebOrigins(webOrigins);
  if (origins.length > 0) {
    app.enableCors({
      origin: origins,
      methods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
      credentials: false,
      maxAge: 600,
    });
  }
  const interceptor = new IdempotencyInterceptor(pool);
  app.useGlobalGuards(
    new GatewayGuard(app.get(Reflector), redis, authenticator),
  );
  app.useGlobalInterceptors(interceptor);
  return interceptor;
}
