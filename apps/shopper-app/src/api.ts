// The shopper app's calls to the Chappi API (packages/contracts/openapi.json).

declare const process: { env: { EXPO_PUBLIC_API_URL?: string } };

// The signed-in user and their spendable points.
export type Account = {
  id: string;
  phone: string;
  name: string;
  points: number;
};

// What the device keeps between launches. The token is short-lived; the refresh token gets a new
// one and works once.
export type Session = { token: string; refreshToken: string };

export type LedgerEntry = {
  id: string;
  points: number;
  description: string;
  createdAt: string;
};

export type StoreInfo = { id: string; name: string };
export type Product = { id: string; name: string; priceKobo: number };
export type ShoppingItem = Product & { quantity: number; available: boolean };
export type ShoppingList = {
  items: ShoppingItem[];
  estimate: { totalKobo: number; points: number } | null;
};
export type AppNotification = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
};

type Me = { id: string; phone: string; name: string };
type SessionReply = { token: string; refreshToken: string; me: Me };
type Sale = { id: string; storeId: string; status: string; totalKobo: number };

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string = '',
  ) {
    super(message);
  }
}

// The API asks every write to carry a key, so a retry after a dropped connection is not applied
// twice. Only uniqueness matters here, not secrecy.
export function idempotencyKey(random: () => number = Math.random): string {
  const hex = Array.from({ length: 32 }, () =>
    Math.floor(random() * 16).toString(16),
  ).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

declare const __DEV__: boolean;

async function request<T>(
  path: string,
  options: {
    token?: string;
    body?: object;
    method?: 'GET' | 'POST' | 'PUT';
  } = {},
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  if (!apiUrl)
    throw new Error('Set EXPO_PUBLIC_API_URL to the Chappi API address.');
  if (!__DEV__ && !apiUrl.startsWith('https://'))
    throw new Error('The production API address must use HTTPS.');
  const method = options.method || 'GET';
  let response: Response;
  try {
    response = await fetchFn(`${apiUrl}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(method === 'GET' ? {} : { 'Idempotency-Key': idempotencyKey() }),
        ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new Error(
      'Cannot reach Chappi. Check your connection and try again.',
    );
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof result.message === 'string'
        ? result.message
        : 'The request failed. Try again.';
    throw new ApiError(
      message,
      response.status,
      typeof result.error === 'string' ? result.error : '',
    );
  }
  return result as T;
}

// Told when a session is renewed or ends, so the app can keep or forget it.
let sessionChanged: (session: Session | null) => void = () => undefined;
export function onSessionChange(
  listener: (session: Session | null) => void,
): void {
  sessionChanged = listener;
}

// A signed-in call. An expired token is renewed once with the refresh token and the call is
// tried again; if that fails, the session has ended and the shopper signs in again.
async function signed<T>(
  session: Session,
  path: string,
  options: { body?: object; method?: 'GET' | 'POST' | 'PUT' } = {},
): Promise<T> {
  try {
    return await request<T>(path, { ...options, token: session.token });
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) throw error;
    let fresh: SessionReply;
    try {
      fresh = await request<SessionReply>('/v1/auth/refresh', {
        method: 'POST',
        body: { refreshToken: session.refreshToken },
      });
    } catch {
      sessionChanged(null);
      throw error;
    }
    session.token = fresh.token;
    session.refreshToken = fresh.refreshToken;
    sessionChanged({ ...session });
    return request<T>(path, { ...options, token: session.token });
  }
}

export function readSession(saved: string | null): Session | null {
  if (!saved) return null;
  try {
    const value = JSON.parse(saved) as Partial<Session>;
    return typeof value.token === 'string' &&
      typeof value.refreshToken === 'string'
      ? { token: value.token, refreshToken: value.refreshToken }
      : null;
  } catch {
    // A token saved by the old app; the shopper signs in again.
    return null;
  }
}

export const api = {
  sendCode: (phone: string) =>
    request<{ sentTo: string }>('/v1/auth/codes', {
      method: 'POST',
      body: { phone },
    }),
  signIn: async (
    phone: string,
    code: string,
  ): Promise<{ session: Session; account: Account }> => {
    const reply = await request<SessionReply>('/v1/auth/sessions', {
      method: 'POST',
      body: { phone, code },
    });
    const session = { token: reply.token, refreshToken: reply.refreshToken };
    const { points } = await signed<{ points: number }>(
      session,
      '/v1/me/points',
    );
    return {
      session,
      account: {
        id: reply.me.id,
        phone: reply.me.phone,
        name: reply.me.name,
        points,
      },
    };
  },
  account: async (session: Session): Promise<Account> => {
    const me = await signed<Me>(session, '/v1/me');
    const { points } = await signed<{ points: number }>(
      session,
      '/v1/me/points',
    );
    return { id: me.id, phone: me.phone, name: me.name, points };
  },
  signOut: (session: Session) =>
    request<{ signedOut: boolean }>('/v1/auth/sign-out', {
      method: 'POST',
      token: session.token,
      body: { refreshToken: session.refreshToken },
    }),
  history: async (session: Session): Promise<{ entries: LedgerEntry[] }> => {
    const page = await signed<{
      items: { id: string; points: number; description: string; at: string }[];
    }>(session, '/v1/me/points/history');
    return {
      entries: page.items.map((i) => ({
        id: i.id,
        points: i.points,
        description: i.description,
        createdAt: i.at,
      })),
    };
  },
  // The shopper scans the sale QR. The sale is verified at once; its points post a few seconds
  // later, once the fraud check has run.
  claimSale: async (
    session: Session,
    qrPayload: string,
  ): Promise<{ storeName: string }> => {
    const sale = await signed<Sale>(session, '/v1/sale-claims', {
      method: 'POST',
      body: { token: qrPayload, payWithPoints: false },
    });
    const store = await signed<{ name: string }>(
      session,
      `/v1/stores/${sale.storeId}`,
    ).catch(() => null);
    return { storeName: store?.name ?? 'the shop' };
  },
};

export const testing = { request, signed };
