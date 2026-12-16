import { createMockFetch } from '../../../packages/contracts/src/mock/router.js';

// The test version on chappi.store runs every screen against sample data in the browser.
// It sends nothing anywhere, and each page load starts from fresh data.
export const TEST_API_URL = 'https://test.chappi.store';
export const TEST_PHONE = '08030000002';
export const TEST_CODE = '246810';

// Shoppers type 080...; the sample accounts are stored as +234...
function international(body: string): string {
  return body.replace(/"phone":"0(\d{10})"/, '"phone":"+234$1"');
}

export function testServer(): typeof fetch {
  const mock = createMockFetch();
  return async (input, init) => {
    const body =
      typeof init?.body === 'string' ? international(init.body) : init?.body;
    return mock(input, { ...init, body });
  };
}
