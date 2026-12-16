import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import { describe, expect, it, vi } from 'vitest';
import {
  GatewayGuard,
  PendingAuthenticator,
  Roles,
  Public,
} from '../apps/api/src/gateway.js';
import type {
  Authenticator,
  GatewayRequest,
  GatewayResponse,
} from '../apps/api/src/gateway.js';
import { IdempotencyInterceptor } from '../apps/api/src/idempotency.js';
import { Pool } from 'pg';
import { lastValueFrom, of } from 'rxjs';
import { allowedWebOrigins, trustedProxyCidrs } from '../apps/api/src/app.js';

function context(request: GatewayRequest, handler: () => void) {
  const headers: Record<string, string> = {};
  const response: GatewayResponse = {
    statusCode: 200,
    setHeader: (name, value) => (headers[name] = value),
    status: () => response,
  };
  return {
    headers,
    value: new ExecutionContextHost([request, response], class {}, handler),
  };
}

function request(): GatewayRequest {
  return {
    method: 'GET',
    originalUrl: '/',
    ip: '192.0.2.1',
    headers: {},
    body: null,
  };
}

describe('gateway', () => {
  it('accepts only exact https origins for browser calls', () => {
    expect(allowedWebOrigins(undefined)).toEqual([]);
    expect(
      allowedWebOrigins(' https://chappi.store , http://localhost:8081 '),
    ).toEqual(['https://chappi.store', 'http://localhost:8081']);
    expect(() => allowedWebOrigins('http://chappi.store')).toThrow(
      'https origins only',
    );
    expect(() => allowedWebOrigins('https://chappi.store/app')).toThrow(
      'no path',
    );
    expect(() => allowedWebOrigins('*')).toThrow('not an address');
  });

  it('only accepts explicitly specified proxy addresses and CIDRs', () => {
    expect(trustedProxyCidrs(undefined)).toEqual([]);
    expect(trustedProxyCidrs('192.0.2.0/24, ::1/128')).toEqual([
      '192.0.2.0/24',
      '::1/128',
    ]);
    for (const invalid of [
      '',
      'loopback',
      '192.0.2.1/33',
      '::1/-1',
      '0.0.0.0/24/1',
    ]) {
      expect(() => trustedProxyCidrs(invalid)).toThrow();
    }
  });
  it('fails closed until authentication is implemented and allows explicitly public reads', async () => {
    const redis = { eval: vi.fn().mockResolvedValue([1, 60]) };
    const guard = new GatewayGuard(
      new Reflector(),
      redis,
      new PendingAuthenticator(),
    );
    const protectedHandler = () => {};
    const publicHandler = () => {};
    Public()(publicHandler);
    await expect(
      guard.canActivate(context(request(), protectedHandler).value),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      guard.canActivate(context(request(), publicHandler).value),
    ).resolves.toBe(true);
  });

  it('enforces roles based on the verified caller', async () => {
    const redis = { eval: vi.fn().mockResolvedValue([1, 60]) };
    const authenticator: Authenticator = {
      authenticate: async () => ({ id: 'user', roles: ['cashier'] }),
    };
    const handler = () => {};
    Roles('owner')(handler);
    const guard = new GatewayGuard(new Reflector(), redis, authenticator);
    await expect(
      guard.canActivate(context(request(), handler).value),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns 429 with Retry-After at the anonymous limit', async () => {
    const redis = { eval: vi.fn().mockResolvedValue([31, 45]) };
    const guard = new GatewayGuard(
      new Reflector(),
      redis,
      new PendingAuthenticator(),
    );
    const handler = () => {};
    Public()(handler);
    const ctx = context(request(), handler);
    await expect(guard.canActivate(ctx.value)).rejects.toMatchObject({
      status: 429,
    });
    expect(ctx.headers['Retry-After']).toBe('45');
  });

  it('rejects invalid keys and anonymous writes without connecting to PostgreSQL', async () => {
    const pool = new Pool();
    const connect = vi.spyOn(pool, 'connect');
    const interceptor = new IdempotencyInterceptor(pool);
    const req = { ...request(), method: 'POST' };
    const handler = { handle: () => of({}) };
    await expect(
      lastValueFrom(
        interceptor.intercept(context(req, () => {}).value, handler),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    req.headers['idempotency-key'] = 'valid-key';
    await expect(
      lastValueFrom(
        interceptor.intercept(context(req, () => {}).value, handler),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(connect).not.toHaveBeenCalled();
    await pool.end();
  });
});
