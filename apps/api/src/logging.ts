import { context, trace } from '@opentelemetry/api';
import type { LoggerService } from '@nestjs/common';

export function log(level: string, message: string, fields: Record<string, unknown> = {}): void {
  const traceId = trace.getSpan(context.active())?.spanContext().traceId ?? null;
  const line = JSON.stringify({ timestamp: new Date().toISOString(), level, message, ...fields, traceId });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
}

export class JsonLogger implements LoggerService {
  log(message: unknown, ...optional: unknown[]): void { log('info', String(message), { details: optional }); }
  error(message: unknown, ...optional: unknown[]): void { log('error', String(message), { details: optional }); }
  warn(message: unknown, ...optional: unknown[]): void { log('warn', String(message), { details: optional }); }
  debug(message: unknown, ...optional: unknown[]): void { log('debug', String(message), { details: optional }); }
  verbose(message: unknown, ...optional: unknown[]): void { log('debug', String(message), { details: optional }); }
}
