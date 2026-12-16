import { registerRootComponent } from 'expo';
import { Root } from './src/Root';
import { connectTo } from './src/api';

declare const process: { env: { EXPO_PUBLIC_TEST_SERVER?: string } };

// Only the website's test build sets EXPO_PUBLIC_TEST_SERVER; store and APK builds call the API.
if (process.env.EXPO_PUBLIC_TEST_SERVER === '1') {
  type TestServer = typeof import('./src/test-server');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const test: TestServer = require('./src/test-server');
  connectTo(test.TEST_API_URL, test.testServer());
}

registerRootComponent(Root);
