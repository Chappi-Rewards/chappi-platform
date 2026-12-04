import { startTelemetry } from './telemetry.js';
import { log } from './logging.js';

const sdk = startTelemetry();
void import('./runtime.js').then(({ startApi }) => startApi(sdk)).catch(async (error: unknown) => {
  log('error', 'API startup failed', { error: String(error) });
  await sdk.shutdown();
  process.exitCode = 1;
});
