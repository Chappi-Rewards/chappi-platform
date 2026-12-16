import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  UnauthorizedException,
} from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { from, lastValueFrom, Observable } from 'rxjs';
import type { GatewayRequest, GatewayResponse } from './gateway.js';
import { log } from './logging.js';

const writes = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const transactions = new AsyncLocalStorage<PoolClient>();

export function currentTransaction(): PoolClient {
  const client = transactions.getStore();
  if (!client) throw new Error('A write must use its gateway transaction');
  return client;
}

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly pool: Pool) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<GatewayRequest>();
    if (!writes.has(request.method)) return next.handle();
    const response = context.switchToHttp().getResponse<GatewayResponse>();
    return from(this.handleWrite(request, response, next));
  }

  private async handleWrite(
    request: GatewayRequest,
    response: GatewayResponse,
    next: CallHandler,
  ): Promise<unknown> {
    const key =
      request.headers['idempotency-key'] ??
      (request.partnerCallback
        ? `callback-${createHash('sha256').update(JSON.stringify(request.body ?? null)).digest('hex')}`
        : undefined);
    if (typeof key !== 'string' || key.length < 8 || key.length > 200 || key.includes(',')) {
      throw new BadRequestException('A single Idempotency-Key of 8 to 200 characters is required');
    }
    const id = request.caller?.id ?? request.anonymousId;
    if (!id) throw new UnauthorizedException('Writes require an authenticated caller');
    const method = request.method;
    const path = request.originalUrl;
    const hash = createHash('sha256')
      .update(JSON.stringify([method, path, request.body ?? null]))
      .digest();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'DELETE FROM gateway.idempotency_keys WHERE caller_id = $1 AND key = $2 AND expires_at <= now()',
        [id, key],
      );
      const inserted = await client.query(
        `INSERT INTO gateway.idempotency_keys (caller_id, key, method, path, request_hash)
         VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING key`,
        [id, key, method, path, hash],
      );
      if (inserted.rowCount === 0) {
        const existing = await client.query<{
          method: string;
          path: string;
          request_hash: Buffer;
          response_status: number | null;
          response_body: unknown;
        }>(
          'SELECT method, path, request_hash, response_status, response_body FROM gateway.idempotency_keys WHERE caller_id = $1 AND key = $2 FOR UPDATE',
          [id, key],
        );
        const saved = existing.rows[0];
        if (!saved) throw new Error('Idempotency record disappeared');
        if (saved.method !== method || saved.path !== path || !saved.request_hash.equals(hash)) {
          throw new ConflictException('Idempotency-Key was already used for a different request');
        }
        if (saved.response_status === null) throw new Error('Idempotency record has no response');
        await client.query('COMMIT');
        response.status(saved.response_status);
        return saved.response_body;
      }

      const body = await transactions.run(client, () => lastValueFrom(next.handle()));
      const json = JSON.stringify(body ?? null);
      if (json === undefined) throw new Error('Write response must be JSON serializable');
      await client.query(
        'UPDATE gateway.idempotency_keys SET response_status = $3, response_body = $4::jsonb WHERE caller_id = $1 AND key = $2',
        [id, key, response.statusCode, json],
      );
      await client.query('COMMIT');
      return body;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        log('error', 'Idempotency transaction rollback failed', { error: String(rollbackError) });
      }
      throw error;
    } finally {
      client.release();
    }
  }
}
