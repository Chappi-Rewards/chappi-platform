import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ start: vi.fn(), config: { value: undefined as unknown } }));
vi.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: class {
    constructor(config: unknown) { mocks.config.value = config; }
    start = mocks.start;
  },
}));
vi.mock('@opentelemetry/instrumentation-http', () => ({ HttpInstrumentation: class {} }));
vi.mock('@opentelemetry/instrumentation-pg', () => ({ PgInstrumentation: class {} }));
vi.mock('@opentelemetry/instrumentation-ioredis', () => ({ IORedisInstrumentation: class {} }));

import { startTelemetry } from '../apps/api/src/telemetry.js';

describe('telemetry configuration', () => {
  it('starts the SDK with HTTP, PostgreSQL and Redis instrumentations', () => {
    startTelemetry();
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(mocks.config.value).toMatchObject({
      serviceName: 'chappi-api',
      instrumentations: [expect.anything(), expect.anything(), expect.anything()],
    });
  });
});
