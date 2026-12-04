import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, it } from 'vitest';

const exec = promisify(execFile);
const enabled = process.env.API_INTEGRATION_TESTS === '1';

describe.skipIf(!enabled)('tracing and relay startup integration', () => {
  it('one trace covers the HTTP request, PostgreSQL write, Redis and relay delivery; readiness and graceful shutdown track dependencies', async () => {
    await exec(process.execPath, ['tests/tracing-child.cjs'], { timeout: 30000, env: process.env });
  }, 40000);
});
