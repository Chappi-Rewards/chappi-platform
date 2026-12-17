// The shopper app's calls to the Chappi API (packages/contracts/openapi.json).

import { APP_REQUEST_TIMEOUT_SECONDS } from '../../../packages/config/params.js';

declare const process: { env: { EXPO_PUBLIC_API_URL?: string } };

// The signed-in user and their spendable points.
export type Account = {
  id: string;
  phone: string;
  name: string;
  points: number;
  // The language chosen on any phone, or null until the shopper chooses.
  language: string | null;
};

// What the device keeps between launches. The token is short-lived; the refresh token gets a new
// one and works once.
export type Session = { token: string; refreshToken: string };

export type LedgerEntry = {
  id: string;
  points: number;
  description: string;
  createdAt: string;
  // The ledger kind (check_in, sale_rewards, redemption...) and the shop on the other side.
  kind: string;
  storeId: string | null;
};

export type StoreInfo = {
  id: string;
  name: string;
  area: string;
  landmark: string;
  distanceM: number | null;
  location: { lat: number; lng: number } | null;
};
export type CheckInState = {
  checkedInToday: boolean;
  streak: number;
  todayPoints: number;
  lagosDay: string;
};
export type Product = { id: string; name: string; priceKobo: number };
export type ShoppingItem = Product & { quantity: number; available: boolean };
export type ShoppingList = {
  items: ShoppingItem[];
  estimate: { totalKobo: number; points: number } | null;
};
// A shop's live offer of one catalogue product.
export type ShopOffer = {
  productId: string;
  name: string;
  priceKobo: number;
  inStock: boolean;
};
export type ShopDetail = StoreInfo & { pointsRateBps: number };
export type OrderLine = {
  productId: string;
  name: string;
  quantity: number;
  unitPriceKobo: number;
  lineTotalKobo: number;
};
export type Order = {
  id: string;
  storeId: string;
  storeName: string;
  lines: OrderLine[];
  totalKobo: number;
  status: 'placed' | 'accepted' | 'ready' | 'handed_over' | 'cancelled';
  paymentStatus: 'held' | 'released' | 'refunded';
  acceptBy: string;
  handoverCode: string | null;
  cancelReason: string | null;
  pointsEarned: number;
  placedAt: string;
};

export type BrandOffer = {
  campaignId: string;
  brandName: string;
  name: string;
  productName: string;
  pointsPerUnit: number;
  endsOn: string;
  storeIds: string[];
};
export type BillKind = 'airtime' | 'data' | 'electricity' | 'tv';
export type Biller = {
  id: string;
  name: string;
  kind: BillKind;
  minKobo: number;
  maxKobo: number;
  customerIdFormat: 'phone' | 'meter' | 'smartcard';
};
export type BillPurchase = {
  id: string;
  billerName: string;
  kind: BillKind;
  customerId: string;
  amountKobo: number;
  pointsUsed: number;
  status: 'successful' | 'refunded';
  token: string | null;
};
export type PinState = {
  pinSet: boolean;
  fingerprintEnabled: boolean;
  lockedUntil: string | null;
};
export type SupportTicket = {
  id: string;
  subject: string;
  status: 'open' | 'resolved';
  messages: { from: 'customer' | 'support'; text: string; at: string }[];
};

export type AppNotification = {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  read: boolean;
};

type Me = {
  id: string;
  phone: string;
  name: string;
  language: string | null;
};
type ListReply = {
  items: {
    id: string;
    productId: string;
    name: string;
    quantity: number;
    priceKobo: number | null;
    available: boolean;
  }[];
  estimate: { totalKobo: number; points: number } | null;
};
// Items nobody stocks show without a price.
function toList(reply: ListReply): ShoppingList {
  return {
    items: reply.items.map((i) => ({
      id: i.productId,
      name: i.name,
      priceKobo: i.priceKobo ?? 0,
      quantity: i.quantity,
      available: i.available,
    })),
    estimate: reply.estimate,
  };
}
type SessionReply = { token: string; refreshToken: string; me: Me };
export type SaleClaimed = {
  storeName: string;
  totalKobo: number;
  points: number;
  pointsRedeemed: number;
  amountDueKobo: number;
};
export type OrderPayment = {
  orderId: string;
  amountKobo: number;
  bankName: string;
  accountNumber: string;
  accountName: string;
  expiresAt: string;
  paid: boolean;
};
type Sale = {
  id: string;
  storeId: string;
  status: string;
  totalKobo: number;
  pointsEarned: number;
  brandPointsEarned: number;
  pointsRedeemed?: number;
  amountDueKobo?: number;
};

let apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '');
let transport: typeof fetch = (input, init) => fetch(input, init);

// The website's test version answers from a built-in test server instead of the Chappi API.
export function connectTo(url: string, fetchFn: typeof fetch): void {
  apiUrl = url.replace(/\/+$/, '');
  transport = fetchFn;
}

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
  fetchFn: typeof fetch = transport,
): Promise<T> {
  if (!apiUrl)
    throw new Error('Set EXPO_PUBLIC_API_URL to the Chappi API address.');
  if (!__DEV__ && !apiUrl.startsWith('https://'))
    throw new Error('The production API address must use HTTPS.');
  const method = options.method || 'GET';
  let response: Response;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A sleeping or lost server gives up after the time limit instead of spinning forever.
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('timeout'));
    }, APP_REQUEST_TIMEOUT_SECONDS * 1000);
  });
  try {
    response = await Promise.race([
      fetchFn(`${apiUrl}${path}`, {
        signal: controller.signal,
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(method === 'GET' ? {} : { 'Idempotency-Key': idempotencyKey() }),
          ...(options.token
            ? { Authorization: `Bearer ${options.token}` }
            : {}),
        },
        ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      }),
      late,
    ]);
  } catch {
    throw new Error(
      'Cannot reach Chappi. Check your connection and try again.',
    );
  } finally {
    clearTimeout(timer);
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
        language: reply.me.language,
      },
    };
  },
  account: async (session: Session): Promise<Account> => {
    const me = await signed<Me>(session, '/v1/me');
    const { points } = await signed<{ points: number }>(
      session,
      '/v1/me/points',
    );
    return {
      id: me.id,
      phone: me.phone,
      name: me.name,
      points,
      language: me.language,
    };
  },
  signOut: (session: Session) =>
    request<{ signedOut: boolean }>('/v1/auth/sign-out', {
      method: 'POST',
      token: session.token,
      body: { refreshToken: session.refreshToken },
    }),
  history: async (session: Session): Promise<{ entries: LedgerEntry[] }> => {
    const page = await signed<{
      items: {
        id: string;
        points: number;
        description: string;
        at: string;
        kind: string;
        storeId: string | null;
      }[];
    }>(session, '/v1/me/points/history');
    return {
      entries: page.items.map((i) => ({
        id: i.id,
        points: i.points,
        description: i.description,
        createdAt: i.at,
        kind: i.kind,
        storeId: i.storeId,
      })),
    };
  },
  // The shopper scans the sale QR. The sale is verified at once; its points post a few seconds
  // later, once the fraud check has run.
  // The chosen language follows the shopper to any phone they sign in on.
  setLanguage: (session: Session, language: string) =>
    signed<object>(session, '/v1/me/language', {
      method: 'PUT',
      body: { language },
    }),
  checkInState: (session: Session) =>
    signed<CheckInState>(session, '/v1/me/check-ins'),
  // A second check-in the same day is refused with already_checked_in (409).
  checkIn: (session: Session) =>
    signed<{ awarded: number; state: CheckInState }>(
      session,
      '/v1/me/check-ins',
      { method: 'POST' },
    ),
  stores: async (
    session: Session,
    near?: { lat: number; lng: number },
  ): Promise<{ stores: StoreInfo[] }> => {
    const query = near ? `?lat=${near.lat}&lng=${near.lng}` : '';
    const page = await signed<{
      items: {
        id: string;
        name: string;
        area: string;
        landmark: string;
        distanceM: number | null;
        location?: { lat: number; lng: number };
      }[];
    }>(session, `/v1/stores${query}`);
    return {
      stores: page.items.map((s) => ({
        id: s.id,
        name: s.name,
        area: s.area,
        landmark: s.landmark,
        distanceM: s.distanceM,
        location: s.location ?? null,
      })),
    };
  },
  // Products to add to the list come from a catalogue search.
  searchProducts: async (
    session: Session,
    words: string,
  ): Promise<{ products: Product[] }> => {
    if (!words.trim()) return { products: [] };
    const page = await signed<{
      items: { id: string; name: string; size?: string | null }[];
    }>(
      session,
      `/v1/catalogue/products?q=${encodeURIComponent(words.trim())}&limit=20`,
    );
    return {
      products: page.items.map((p) => ({
        id: p.id,
        name: p.size ? `${p.name} ${p.size}` : p.name,
        priceKobo: 0,
      })),
    };
  },
  shoppingList: async (session: Session): Promise<ShoppingList> =>
    toList(await signed<ListReply>(session, '/v1/me/shopping-list')),
  updateShoppingItem: async (
    session: Session,
    productId: string,
    quantity: number,
  ): Promise<ShoppingList> =>
    toList(
      await signed<ListReply>(
        session,
        `/v1/me/shopping-list/items/${productId}`,
        { method: 'PUT', body: { quantity } },
      ),
    ),
  notifications: async (
    session: Session,
  ): Promise<{ notifications: AppNotification[]; unread: number }> => {
    const inbox = await signed<{ items: AppNotification[]; unread: number }>(
      session,
      '/v1/me/notifications',
    );
    return { notifications: inbox.items, unread: inbox.unread };
  },
  markNotificationsRead: (session: Session) =>
    signed<{ unread: number }>(session, '/v1/me/notifications/read', {
      method: 'POST',
    }),
  store: async (session: Session, storeId: string): Promise<ShopDetail> => {
    const store = await signed<{
      id: string;
      name: string;
      area: string;
      landmark: string;
      pointsRateBps: number;
      location?: { lat: number; lng: number };
    }>(session, `/v1/stores/${storeId}`);
    return {
      id: store.id,
      name: store.name,
      area: store.area,
      landmark: store.landmark,
      distanceM: null,
      location: store.location ?? null,
      pointsRateBps: store.pointsRateBps,
    };
  },
  storeOffers: async (
    session: Session,
    storeId: string,
    words = '',
  ): Promise<ShopOffer[]> => {
    const query = words.trim() ? `?q=${encodeURIComponent(words.trim())}` : '';
    const page = await signed<{
      items: {
        product: { id: string; name: string; size: string };
        priceKobo: number;
        stock: number;
      }[];
    }>(session, `/v1/stores/${storeId}/offers${query}`);
    return page.items.map((o) => ({
      productId: o.product.id,
      name: o.product.size
        ? `${o.product.name} ${o.product.size}`
        : o.product.name,
      priceKobo: o.priceKobo,
      inStock: o.stock > 0,
    }));
  },
  // A pickup order from one shop. The payment is held until the shopper collects.
  placeOrder: (
    session: Session,
    storeId: string,
    lines: { productId: string; quantity: number }[],
  ) =>
    signed<Order>(session, '/v1/orders', {
      method: 'POST',
      body: {
        clientOrderId: idempotencyKey(),
        storeId,
        lines,
        fulfilment: 'pickup',
      },
    }),
  orders: async (session: Session): Promise<Order[]> =>
    (await signed<{ items: Order[] }>(session, '/v1/me/orders')).items,
  order: (session: Session, orderId: string) =>
    signed<Order>(session, `/v1/orders/${orderId}`),
  cancelOrder: (session: Session, orderId: string) =>
    signed<Order>(session, `/v1/orders/${orderId}/cancel`, {
      method: 'POST',
      body: { reason: 'shopper_request' },
    }),
  offers: async (session: Session): Promise<BrandOffer[]> => {
    const list = await signed<{
      items: {
        campaignId: string;
        brandName: string;
        name: string;
        product: { name: string; size: string };
        shopperPointsPerUnit: number;
        endsOn: string;
        storeIds: string[];
      }[];
    }>(session, '/v1/offers');
    return list.items.map((o) => ({
      campaignId: o.campaignId,
      brandName: o.brandName,
      name: o.name,
      productName: o.product.size
        ? `${o.product.name} ${o.product.size}`
        : o.product.name,
      pointsPerUnit: o.shopperPointsPerUnit,
      endsOn: o.endsOn,
      storeIds: o.storeIds,
    }));
  },
  billers: async (session: Session, kind: BillKind): Promise<Biller[]> =>
    (
      await signed<{ items: Biller[] }>(
        session,
        `/v1/bills/billers?kind=${kind}`,
      )
    ).items,
  // Shoppers pay bills with points, approved with their transaction PIN.
  buyBill: (
    session: Session,
    input: {
      billerId: string;
      customerId: string;
      amountKobo: number;
      pin: string;
    },
  ) =>
    signed<BillPurchase>(session, '/v1/bill-purchases', {
      method: 'POST',
      body: {
        clientPurchaseId: idempotencyKey(),
        billerId: input.billerId,
        customerId: input.customerId,
        amountKobo: input.amountKobo,
        payWith: 'points',
        approval: { method: 'pin', pin: input.pin },
      },
    }),
  pinState: (session: Session) =>
    signed<PinState>(session, '/v1/me/transaction-pin'),
  setPin: (session: Session, pin: string, currentPin?: string) =>
    signed<PinState>(session, '/v1/me/transaction-pin', {
      method: 'PUT',
      body: currentPin ? { pin, currentPin } : { pin },
    }),
  requestData: (session: Session, kind: 'access' | 'deletion') =>
    signed<{ id: string; status: string }>(session, '/v1/me/data-requests', {
      method: 'POST',
      body: { kind },
    }),
  tickets: async (session: Session): Promise<SupportTicket[]> =>
    (await signed<{ items: SupportTicket[] }>(session, '/v1/support/tickets'))
      .items,
  openTicket: (session: Session, subject: string, text: string) =>
    signed<SupportTicket>(session, '/v1/support/tickets', {
      method: 'POST',
      body: { subject, text },
    }),
  replyToTicket: (session: Session, ticketId: string, text: string) =>
    signed<SupportTicket>(session, `/v1/support/tickets/${ticketId}/messages`, {
      method: 'POST',
      body: { text },
    }),
  // Paying with points needs the shopper's PIN; earning needs nothing more than the scan.
  claimSale: async (
    session: Session,
    qrPayload: string,
    payWithPin?: string,
  ): Promise<SaleClaimed> => {
    const sale = await signed<Sale>(session, '/v1/sale-claims', {
      method: 'POST',
      body: payWithPin
        ? {
            token: qrPayload,
            payWithPoints: true,
            approval: { method: 'pin', pin: payWithPin },
          }
        : { token: qrPayload, payWithPoints: false },
    });
    const store = await signed<{ name: string }>(
      session,
      `/v1/stores/${sale.storeId}`,
    ).catch(() => null);
    return {
      storeName: store?.name ?? '',
      totalKobo: sale.totalKobo,
      points: sale.pointsEarned + sale.brandPointsEarned,
      pointsRedeemed: sale.pointsRedeemed ?? 0,
      amountDueKobo: sale.amountDueKobo ?? sale.totalKobo,
    };
  },
  orderPayment: (session: Session, orderId: string) =>
    signed<OrderPayment>(session, `/v1/orders/${orderId}/payment`),
  payOrderWithPoints: (session: Session, orderId: string, pin: string) =>
    signed<Order>(session, `/v1/orders/${orderId}/pay-with-points`, {
      method: 'POST',
      body: { approval: { method: 'pin', pin } },
    }),
  consents: async (session: Session): Promise<Record<string, boolean>> => {
    const list = await signed<{
      items: { purpose: string; granted: boolean }[];
    }>(session, '/v1/me/consents');
    return Object.fromEntries(list.items.map((c) => [c.purpose, c.granted]));
  },
  setConsent: (
    session: Session,
    purpose: string,
    granted: boolean,
    policyVersion: string,
  ) =>
    signed<object>(session, '/v1/me/consents', {
      method: 'POST',
      body: { purpose, granted, policyVersion, source: 'shopper_app' },
    }),
};

export const testing = { request, signed };
