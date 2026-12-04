export type Account = {
  phone: string;
  name?: string | null;
  homeArea?: string | null;
  consentAt?: string | null;
  consentPolicyVersion?: string | null;
  profileCompletedAt?: string | null;
  lastLoginAt?: string | null;
  points: number;
  streak: number;
  checkedInToday: boolean;
  unreadCount: number;
};

declare const process: { env: { EXPO_PUBLIC_API_URL?: string } };

export type LedgerEntry = {
  id: string;
  points: number;
  description: string;
  createdAt: string;
  funderType: 'merchant' | 'brand' | 'chappi_launch' | null;
  funderName: string | null;
  expiresAt: string | null;
};

export type StoreInfo = {
  id: string;
  name: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  openingHours?: object | null;
  pickupEnabled?: boolean;
  deliveryEnabled?: boolean;
  storeType?: 'independent' | 'chappi_store';
};
export type Product = { id: string; name: string; priceKobo: number };
export type ShoppingItem = Product & { quantity: number; available: boolean };
export type ShoppingList = { items: ShoppingItem[]; estimate: { totalKobo: number; points: number } | null };
export type AppNotification = { id: string; title: string; message: string; createdAt: string; read: boolean };
export type CatalogueProduct = { id: string; gtin: string|null; chappiCode: string|null; brand: string|null; name: string; size: string|null; unit: string|null; category: string|null; photos: string[] };
export type ShoppingListV2 = { list: { id: string; name: string; status: string }; items: Array<CatalogueProduct & { quantity: number }> };
export type StoreOffer = { id: string; merchantId: string; merchantName: string; productId: string; name: string; priceKobo: number; stockCount: number; address?: string|null; latitude?: number|null; longitude?: number|null };

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, options: { token?: string; body?: object; method?: 'GET' | 'POST' | 'PATCH' } = {}): Promise<T> {
  if (!apiUrl) throw new Error('Set EXPO_PUBLIC_API_URL to the Chappi backend address.');
  if (!__DEV__ && !apiUrl.startsWith('https://')) throw new Error('The production API address must use HTTPS.');
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new Error('Cannot reach the Chappi service. Check your connection and backend address.');
  }
  const result = await response.json();
  if (!response.ok) throw new ApiError(typeof result.error === 'string' ? result.error : 'The service request failed.', response.status);
  return result as T;
}

export const api = {
  requestCode: (phone: string) => request<{ message: string }>('/auth/request-code', { method: 'POST', body: { phone } }),
  verifyCode: (phone: string, code: string) => request<{ token: string }>('/auth/verify-code', { method: 'POST', body: { phone, code } }),
  account: (token: string) => request<Account>('/account', { token }),
  logout: (token: string) => request<{ message: string }>('/auth/logout', { token, method: 'POST' }),
  checkIn: (token: string) => request<{ awarded: number; account: Account }>('/checkins', { token, method: 'POST' }),
  history: (token: string) => request<{ entries: LedgerEntry[] }>('/history', { token }),
  stores: (token: string) => request<{ stores: StoreInfo[] }>('/stores', { token }),
  claimPurchase: (token: string, qrPayload: string) => request<{ awarded: number; merchantName: string; account: Account }>('/purchases/claim', { token, method: 'POST', body: { qrPayload } }),
  products: (token: string) => request<{ products: Product[] }>('/products', { token }),
  shoppingList: (token: string) => request<ShoppingList>('/shopping-list', { token }),
  updateShoppingItem: (token: string, productId: string, quantity: number) => request<ShoppingList>('/shopping-list/items', { token, method: 'POST', body: { productId, quantity } }),
  notifications: (token: string) => request<{ notifications: AppNotification[] }>('/notifications', { token }),
  markNotificationsRead: (token: string) => request<{ account: Account }>('/notifications/read', { token, method: 'POST' }),
  updateAccount: (token: string, body: { name?: string; homeArea?: string; policyVersion?: string; consent?: boolean }) => request<Account>('/account', { token, method: 'PATCH', body }),
  deleteAccount: (token: string) => request<{ message: string }>('/account/delete', { token, method: 'POST' }),
  pinStatus: (token: string) => request<{ configured: boolean; locked: boolean }>('/account/pin', { token }),
  setPin: (token: string, pin: string, currentPin?: string) => request<{ message: string }>('/account/pin', { token, method: 'POST', body: { pin, ...(currentPin ? { currentPin } : {}) } }),
  verifyPin: (token: string, pin: string) => request<{ verified: boolean }>('/account/pin/verify', { token, method: 'POST', body: { pin } }),
  catalogue: (token: string) => request<{ products: Array<{ id: string; gtin: string|null; chappiCode: string|null; brand: string|null; name: string; size: string|null; unit: string|null; category: string|null; photos: string[] }> }>('/catalogue', { token }),
  offers: (token: string) => request<{ offers: Array<{ id: string; merchantId: string; merchantName: string; productId: string; name: string; priceKobo: number; stockCount: number; address?: string|null; latitude?: number|null; longitude?: number|null }> }>('/offers', { token }),
  privacyRequest: (token: string, type: 'export'|'deletion'|'correction'|'withdraw_consent') => request<{ request: unknown }>('/account/privacy-request', { token, method: 'POST', body: { type } }),
  exportAccount: (token: string) => request<{ exportedAt: string; profile: unknown; consent: unknown[]; ledger: unknown[]; notifications: unknown[]; shoppingList: unknown[] }>('/account/export', { token }),
  withdrawConsent: (token: string) => request<{ consent: boolean }>('/account/consent/withdraw', { token, method: 'POST' }),
  shoppingListV2: (token: string) => request<ShoppingListV2>('/shopping-list-v2', { token }),
  updateShoppingItemV2: (token: string, productId: string, quantity: number) => request<{ message: string }>('/shopping-list-v2/items', { token, method: 'POST', body: { productId: Number(productId), quantity } }),
  executeRedemption: (token: string, body: { partnerCode?: string; type: 'airtime'|'data'|'electricity'; provider: string; destination: string; amount: number; pin: string }) => request<{ redemptionId: string; status: string; message: string }>('/redemptions/execute', { token, method: 'POST', body }),
};
