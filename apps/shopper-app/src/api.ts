export type Account = {
  phone: string;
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
};

export type StoreInfo = { id: string; name: string };
export type Product = { id: string; name: string; priceKobo: number };
export type ShoppingItem = Product & { quantity: number; available: boolean };
export type ShoppingList = { items: ShoppingItem[]; estimate: { totalKobo: number; points: number } | null };
export type AppNotification = { id: string; title: string; message: string; createdAt: string; read: boolean };

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function request<T>(path: string, options: { token?: string; body?: object; method?: 'GET' | 'POST' } = {}): Promise<T> {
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
};
