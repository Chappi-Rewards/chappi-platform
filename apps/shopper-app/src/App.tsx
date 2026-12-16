import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import {
  I18nProvider,
  color,
  fontStyle,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import {
  api,
  ApiError,
  onSessionChange,
  readSession,
  type Account,
  type AppNotification,
  type CheckInState,
  type BillKind,
  type Biller,
  type BillPurchase,
  type BrandOffer,
  type LedgerEntry,
  type SupportTicket,
  type Order,
  type Product,
  type Session,
  type ShopDetail,
  type ShopOffer,
  type ShoppingList,
  type OrderPayment,
  type SaleClaimed,
  type StoreInfo,
} from './api.js';
import {
  basketFromList,
  emptyBasket,
  itemCount,
  setQuantity,
  type Basket,
} from './basket.js';
import { Icon, type IconName } from './icons.js';
import { internationalPhone } from './phone.js';
import { session as storage } from './platform.js';
import { checkForUpdate, fromWebsite, type UpdateOffer } from './updates.js';
import { Notice, Panel, Row } from './ui.js';
import { List, WalkIn, type ListShop } from './screens/List.js';
import {
  Cart,
  OrderPay,
  type PayWith,
  OrderCancelled,
  OrderPlaced,
  Orders,
  OrderStatus,
} from './screens/Orders.js';
import { Shop, Shops } from './screens/Shops.js';
import { OfferCard, OfferDetail, Offers } from './screens/Offers.js';
import { BillDone, Bills, type BillRequest } from './screens/Bills.js';
import {
  DataDone,
  Help,
  HelpAnswer,
  HelpChat,
  Pin,
  Privacy,
  Terms,
  type ConsentPurpose,
  type Question,
} from './screens/Account.js';
import { CheckIn } from './screens/CheckIn.js';
import { Home, type HomeAction } from './screens/Home.js';
import { Me } from './screens/Me.js';
import { Notices } from './screens/Notices.js';
import { Points, PointsDetail } from './screens/Points.js';
import {
  GiveNumber,
  PaidWithPoints,
  SaleChoice,
  Scan,
  ScanDone,
} from './screens/Scan.js';
import { distanceText } from './screens/Shops.js';
import {
  PRIVACY_POLICY_URL,
  PRIVACY_POLICY_VERSION,
  SUPPORT_PHONE,
  TERMS_URL,
} from '../../../packages/config/params.js';
import { EnterCode, Language, SignIn } from './screens/SignIn.js';

const SESSION_KEY = 'chappi_session_token';
const LANGUAGE_KEY = 'chappi_language';

export type Place =
  | 'signIn'
  | 'code'
  | 'language'
  | 'home'
  | 'checkIn'
  | 'notices'
  | 'points'
  | 'pointsDetail'
  | 'scan'
  | 'giveNumber'
  | 'scanDone'
  | 'shops'
  | 'shop'
  | 'pickShop'
  | 'basket'
  | 'orderPlaced'
  | 'order'
  | 'orderCancelled'
  | 'orders'
  | 'list'
  | 'walkIn'
  | 'offers'
  | 'offer'
  | 'bills'
  | 'billDone'
  | 'pin'
  | 'help'
  | 'helpAnswer'
  | 'helpChat'
  | 'yourData'
  | 'dataDone'
  | 'saleChoice'
  | 'paidDone'
  | 'orderPay'
  | 'terms'
  | 'me';

type Tab = 'home' | 'shops' | 'scan' | 'offers' | 'me';
const TABS: {
  place: Tab;
  icon: IconName;
  key:
    | 'shopper.tab.home'
    | 'shopper.tab.shops'
    | 'shopper.tab.scan'
    | 'shopper.tab.offers'
    | 'shopper.tab.me';
}[] = [
  { place: 'home', icon: 'home', key: 'shopper.tab.home' },
  { place: 'shops', icon: 'pin', key: 'shopper.tab.shops' },
  { place: 'scan', icon: 'scan', key: 'shopper.tab.scan' },
  { place: 'offers', icon: 'tag', key: 'shopper.tab.offers' },
  { place: 'me', icon: 'user', key: 'shopper.tab.me' },
];

// Where Back goes from each screen that is not a tab.
const PARENT: Record<Exclude<Place, Tab | 'signIn'>, Place> = {
  code: 'signIn',
  language: 'me',
  checkIn: 'home',
  notices: 'home',
  points: 'home',
  pointsDetail: 'points',
  giveNumber: 'scan',
  scanDone: 'home',
  shop: 'shops',
  pickShop: 'list',
  basket: 'shop',
  orderPlaced: 'home',
  order: 'orders',
  orderCancelled: 'home',
  orders: 'me',
  list: 'home',
  walkIn: 'list',
  offer: 'offers',
  bills: 'home',
  billDone: 'home',
  pin: 'me',
  help: 'me',
  helpAnswer: 'help',
  helpChat: 'help',
  yourData: 'me',
  dataDone: 'me',
  saleChoice: 'scan',
  paidDone: 'home',
  orderPay: 'order',
  terms: 'me',
};

function isTab(place: Place): place is Tab {
  return TABS.some((tab) => tab.place === place);
}

export function App({ testVersion }: { testVersion: boolean }) {
  // The language is kept on the phone and, once signed in, on the account, so it follows the
  // shopper to any phone.
  const { translator, saveToAccount } = useMemo(() => {
    const account: { save: ((code: string) => Promise<void>) | null } = {
      save: null,
    };
    const translator = new Translator(undefined, {
      load: () => storage.get(LANGUAGE_KEY),
      save: async (code) => {
        await storage.set(LANGUAGE_KEY, code);
        await account.save?.(code);
      },
    });
    void translator.restore();
    return {
      translator,
      saveToAccount: (save: ((code: string) => Promise<void>) | null) => {
        account.save = save;
      },
    };
  }, []);
  return (
    <I18nProvider translator={translator}>
      <Shell
        testVersion={testVersion}
        translator={translator}
        saveToAccount={saveToAccount}
      />
    </I18nProvider>
  );
}

function Shell({
  testVersion,
  translator,
  saveToAccount,
}: {
  testVersion: boolean;
  translator: Translator;
  saveToAccount: (save: ((code: string) => Promise<void>) | null) => void;
}) {
  const t = useT();
  const [place, setPlace] = useState<Place>('signIn');
  const [languageBack, setLanguageBack] = useState<Place>('me');
  const [restoring, setRestoring] = useState(true);
  const [token, setToken] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [phone, setPhone] = useState('');
  const [signInProblem, setSignInProblem] = useState<string | null>(null);
  const [signInBusy, setSignInBusy] = useState(false);
  const [checkIn, setCheckIn] = useState<CheckInState | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [notices, setNotices] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<LedgerEntry[]>([]);
  const [stores, setStores] = useState<Record<string, string>>({});
  const [entry, setEntry] = useState<LedgerEntry | null>(null);
  const [scanBusy, setScanBusy] = useState(false);
  const [scanProblem, setScanProblem] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<{
    storeName: string;
    totalKobo: number;
    points: number;
  } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [storeList, setStoreList] = useState<StoreInfo[]>([]);
  const [shop, setShop] = useState<ShopDetail | null>(null);
  const [offers, setOffers] = useState<ShopOffer[]>([]);
  const [basket, setBasket] = useState<Basket | null>(null);
  const [placing, setPlacing] = useState(false);
  const [order, setOrder] = useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [cancelling, setCancelling] = useState(false);
  const [list, setList] = useState<ShoppingList | null>(null);
  const [results, setResults] = useState<Product[]>([]);
  const [listBusy, setListBusy] = useState(false);
  const [brandOffers, setBrandOffers] = useState<BrandOffer[]>([]);
  const [offer, setOffer] = useState<BrandOffer | null>(null);
  const [billKind, setBillKind] = useState<BillKind>('airtime');
  const [billers, setBillers] = useState<Biller[]>([]);
  const [billBusy, setBillBusy] = useState(false);
  const [billProblem, setBillProblem] = useState<string | null>(null);
  const [bill, setBill] = useState<BillPurchase | null>(null);
  const [pinSet, setPinSet] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinProblem, setPinProblem] = useState<string | null>(null);
  const [question, setQuestion] = useState<Question>('missing');
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [chatBusy, setChatBusy] = useState(false);
  const [dataKind, setDataKind] = useState<'access' | 'deletion'>('access');
  const [dataBusy, setDataBusy] = useState(false);
  const [scanned, setScanned] = useState<string | null>(null);
  const [paid, setPaid] = useState<SaleClaimed | null>(null);
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null);
  const [pickFor, setPickFor] = useState<'order' | 'price'>('order');
  const [listShop, setListShop] = useState<(ListShop & { id: string }) | null>(
    null,
  );
  const [orderPaidWithPoints, setOrderPaidWithPoints] = useState(false);
  const [placeProblem, setPlaceProblem] = useState<string | null>(null);
  const [payment, setPayment] = useState<OrderPayment | null>(null);
  const [consents, setConsents] = useState<Record<string, boolean>>({});
  const [update, setUpdate] = useState<UpdateOffer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const explain = useCallback(
    (error: unknown) =>
      error instanceof ApiError && error.status < 500
        ? error.message
        : t('state.error'),
    [t],
  );

  const go = useCallback((next: Place) => {
    setProblem(null);
    setPlace(next);
  }, []);
  const back = useCallback(() => {
    if (place === 'language') return go(languageBack);
    if (isTab(place) || place === 'signIn') return go('home');
    go(PARENT[place]);
  }, [place, languageBack, go]);

  // A renewed session is kept for the next launch; an ended one is forgotten.
  useEffect(() => {
    onSessionChange((next) => {
      if (next) {
        void storage.set(SESSION_KEY, JSON.stringify(next));
        setToken(next);
      } else {
        void storage.remove(SESSION_KEY);
        setToken(null);
        setAccount(null);
        setPlace('signIn');
      }
    });
  }, []);

  const enter = useCallback(
    async (next: Session, nextAccount: Account) => {
      setToken(next);
      setAccount(nextAccount);
      saveToAccount(async (code) => {
        await api.setLanguage(next, code);
      });
      // A language chosen on another phone follows the shopper here.
      if (nextAccount.language && nextAccount.language !== translator.language)
        await translator
          .setLanguage(nextAccount.language)
          .catch(() => undefined);
      setPlace('home');
    },
    [saveToAccount, translator],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const saved = readSession(await storage.get(SESSION_KEY));
      if (!saved) {
        await storage.remove(SESSION_KEY);
        return;
      }
      try {
        const restored = await api.account(saved);
        if (active) await enter(saved, restored);
      } catch (error) {
        // The session has ended: sign in again.
        if (error instanceof ApiError && error.status === 401)
          await storage.remove(SESSION_KEY);
      }
    })().finally(() => {
      if (active) setRestoring(false);
    });
    if (fromWebsite()) void checkForUpdate().then(setUpdate);
    return () => {
      active = false;
    };
  }, [enter]);

  const refresh = useCallback(async () => {
    if (!token) return;
    const [nextAccount, nextCheckIn, inbox] = await Promise.all([
      api.account(token),
      api.checkInState(token),
      api.notifications(token),
    ]);
    setAccount(nextAccount);
    setCheckIn(nextCheckIn);
    setNotices(inbox.notifications);
    setUnread(inbox.unread);
  }, [token]);

  useEffect(() => {
    if (place === 'home')
      refresh().catch((error) => setProblem(explain(error)));
  }, [place, refresh, explain]);

  useEffect(() => {
    if (!token || (place !== 'points' && place !== 'pointsDetail')) return;
    let active = true;
    setLoading(true);
    Promise.all([api.history(token), api.stores(token)])
      .then(([page, list]) => {
        if (!active) return;
        setHistory(page.entries);
        setStores(Object.fromEntries(list.stores.map((s) => [s.id, s.name])));
      })
      .catch((error) => active && setProblem(explain(error)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [token, place === 'points', explain]);

  // Each screen loads what it shows when it opens. The open order is reloaded when its screen
  // opens, not each time it changes.
  const orderId = order?.id;
  useEffect(() => {
    if (!token) return;
    let active = true;
    const load = async () => {
      if (place === 'shops' || place === 'pickShop') {
        setLoading(true);
        const { stores: found } = await api.stores(token, me ?? undefined);
        if (active) setStoreList(found);
      } else if (place === 'yourData') {
        const found = await api.consents(token);
        if (active) setConsents(found);
      } else if (place === 'basket' || place === 'saleChoice') {
        const state = await api.pinState(token);
        if (active) setPinSet(state.pinSet);
      } else if (place === 'list' || place === 'home') {
        const [next, found] = await Promise.all([
          api.shoppingList(token),
          api.offers(token),
        ]);
        if (active) {
          setList(next);
          setBrandOffers(found);
        }
      } else if (place === 'offers') {
        setLoading(true);
        const found = await api.offers(token);
        if (active) setBrandOffers(found);
      } else if (place === 'offer') {
        const { stores: found } = await api.stores(token);
        if (active) setStoreList(found);
      } else if (place === 'bills' || place === 'pin') {
        const state = await api.pinState(token);
        if (active) setPinSet(state.pinSet);
      } else if (place === 'helpChat') {
        const [latest] = await api.tickets(token);
        if (active) setTicket(latest?.status === 'open' ? latest : null);
      } else if (place === 'orders') {
        setLoading(true);
        const next = await api.orders(token);
        if (active) setOrders(next);
      } else if (place === 'order' && orderId) {
        const next = await api.order(token, orderId);
        if (active) setOrder(next);
      }
    };
    load()
      .catch((error) => active && setProblem(explain(error)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [token, place, orderId, explain]);

  // Android's back button follows the same map as the Back arrow.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (place === 'home' || place === 'signIn') return false;
      back();
      return true;
    });
    return () => sub.remove();
  }, [place, back]);

  const sendCode = async () => {
    const full = internationalPhone(phone);
    if (!full) return setSignInProblem(t('shopper.signIn.invalid'));
    setSignInBusy(true);
    setSignInProblem(null);
    try {
      await api.sendCode(full);
      go('code');
    } catch (error) {
      setSignInProblem(explain(error));
    } finally {
      setSignInBusy(false);
    }
  };

  const signIn = async (code: string) => {
    const full = internationalPhone(phone);
    if (!full || signInBusy) return;
    setSignInBusy(true);
    setSignInProblem(null);
    try {
      const result = await api.signIn(full, code);
      await storage.set(SESSION_KEY, JSON.stringify(result.session));
      await enter(result.session, result.account);
    } catch (error) {
      setSignInProblem(explain(error));
    } finally {
      setSignInBusy(false);
    }
  };

  const doCheckIn = async () => {
    if (!token) return;
    setCheckingIn(true);
    try {
      const result = await api.checkIn(token);
      setCheckIn(result.state);
      setAccount(await api.account(token));
    } catch (error) {
      if (error instanceof ApiError && error.status === 409)
        setCheckIn(await api.checkInState(token).catch(() => checkIn));
      else setProblem(explain(error));
    } finally {
      setCheckingIn(false);
    }
  };

  const claim = async (payload: string) => {
    if (!token) return;
    setScanBusy(true);
    setScanProblem(null);
    try {
      setClaimed(await api.claimSale(token, payload));
      go('scanDone');
    } catch (error) {
      setScanProblem(explain(error));
    } finally {
      setScanBusy(false);
    }
  };

  const openShop = async (store: StoreInfo) => {
    if (!token) return;
    setLoading(true);
    setOffers([]);
    go('shop');
    try {
      const [detail, found] = await Promise.all([
        api.store(token, store.id),
        api.storeOffers(token, store.id),
      ]);
      setShop({ ...detail, distanceM: store.distanceM });
      setOffers(found);
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setLoading(false);
    }
  };

  const searchShop = async (words: string) => {
    if (!token || !shop) return;
    setLoading(true);
    try {
      setOffers(await api.storeOffers(token, shop.id, words));
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setLoading(false);
    }
  };

  const changeBasket = (offer: ShopOffer, quantity: number) => {
    if (!shop) return;
    const base =
      basket?.storeId === shop.id
        ? basket
        : emptyBasket(shop.id, shop.name, shop.pointsRateBps);
    setBasket(setQuantity(base, offer, quantity));
  };

  // Ordering the list: the chosen shop's offers fill the basket with what it has in stock.
  const orderListAt = async (store: StoreInfo) => {
    if (!token || !list) return;
    setLoading(true);
    try {
      const [detail, found] = await Promise.all([
        api.store(token, store.id),
        api.storeOffers(token, store.id),
      ]);
      const { basket: filled, missing } = basketFromList(
        emptyBasket(detail.id, detail.name, detail.pointsRateBps),
        list.items,
        found,
      );
      setShop({ ...detail, distanceM: store.distanceM });
      setOffers(found);
      setBasket(filled);
      go(itemCount(filled) ? 'basket' : 'shop');
      if (missing) setProblem(t('shopper.list.missing', { count: missing }));
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setLoading(false);
    }
  };

  const placeOrder = async (payWith: PayWith, pin: string) => {
    if (!token || !basket) return;
    setPlacing(true);
    setPlaceProblem(null);
    try {
      const placed = await api.placeOrder(
        token,
        basket.storeId,
        basket.lines.map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
        })),
      );
      setOrder(placed);
      setBasket(null);
      setOrderPaidWithPoints(false);
      go('orderPlaced');
      if (payWith === 'points') {
        await api.payOrderWithPoints(token, placed.id, pin);
        setOrderPaidWithPoints(true);
        setAccount(await api.account(token));
      }
    } catch (error) {
      setPlaceProblem(explain(error));
      setProblem(explain(error));
    } finally {
      setPlacing(false);
    }
  };

  const cancelOrder = async () => {
    if (!token || !order) return;
    setCancelling(true);
    try {
      setOrder(await api.cancelOrder(token, order.id));
      go('orderCancelled');
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setCancelling(false);
    }
  };

  const searchProducts = async (words: string) => {
    if (!token) return;
    try {
      setResults((await api.searchProducts(token, words)).products);
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const changeList = async (
    product: Pick<Product, 'id' | 'name'>,
    quantity: number,
  ) => {
    if (!token) return;
    setListBusy(true);
    try {
      setList(await api.updateShoppingItem(token, product.id, quantity));
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setListBusy(false);
    }
  };

  useEffect(() => {
    if (!token || place !== 'bills') return;
    let active = true;
    setBillers([]);
    api
      .billers(token, billKind)
      .then((found) => active && setBillers(found))
      .catch((error) => active && setProblem(explain(error)));
    return () => {
      active = false;
    };
  }, [token, place, billKind, explain]);

  const buyBill = async (request: BillRequest) => {
    if (!token) return;
    setBillBusy(true);
    setBillProblem(null);
    try {
      setBill(await api.buyBill(token, request));
      setAccount(await api.account(token));
      go('billDone');
    } catch (error) {
      setBillProblem(explain(error));
    } finally {
      setBillBusy(false);
    }
  };

  const savePin = async (pin: string, current?: string) => {
    if (!token) return;
    setPinBusy(true);
    setPinProblem(null);
    try {
      const state = await api.setPin(token, pin, current);
      setPinSet(state.pinSet);
      back();
    } catch (error) {
      setPinProblem(explain(error));
    } finally {
      setPinBusy(false);
    }
  };

  const sendHelp = async (text: string) => {
    if (!token) return;
    setChatBusy(true);
    try {
      setTicket(
        ticket
          ? await api.replyToTicket(token, ticket.id, text)
          : await api.openTicket(token, t('shopper.help.subject'), text),
      );
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setChatBusy(false);
    }
  };

  // The phone's location orders the shops and puts the shopper on the map, where the browser
  // or phone shares it.
  useEffect(() => {
    if (place !== 'shops' || me) return;
    const geo = (
      globalThis as {
        navigator?: {
          geolocation?: {
            getCurrentPosition: (
              ok: (p: {
                coords: { latitude: number; longitude: number };
              }) => void,
              no: () => void,
            ) => void;
          };
        };
      }
    ).navigator?.geolocation;
    geo?.getCurrentPosition(
      (p) => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => undefined,
    );
  }, [place, me]);

  const payAtTill = async (pin: string) => {
    if (!token || !scanned) return;
    setScanBusy(true);
    setScanProblem(null);
    try {
      setPaid(await api.claimSale(token, scanned, pin));
      setAccount(await api.account(token));
      go('paidDone');
    } catch (error) {
      setScanProblem(explain(error));
    } finally {
      setScanBusy(false);
    }
  };

  const priceListAt = async (store: StoreInfo) => {
    if (!token) return;
    setLoading(true);
    try {
      const [detail, found] = await Promise.all([
        api.store(token, store.id),
        api.storeOffers(token, store.id),
      ]);
      setListShop({
        id: detail.id,
        name: detail.name,
        distance: distanceText(store.distanceM, t),
        offers: found,
        pointsRateBps: detail.pointsRateBps,
      });
      go('list');
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setLoading(false);
    }
  };

  const openPayment = async () => {
    if (!token || !order) return;
    setPayment(null);
    go('orderPay');
    try {
      setPayment(await api.orderPayment(token, order.id));
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const directions = async () => {
    if (!token || !order) return;
    try {
      const store = await api.store(token, order.storeId);
      if (store.location)
        await Linking.openURL(
          `https://www.google.com/maps/dir/?api=1&destination=${store.location.lat},${store.location.lng}`,
        );
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const setConsent = async (purpose: ConsentPurpose, granted: boolean) => {
    if (!token) return;
    setConsents((was) => ({ ...was, [purpose]: granted }));
    try {
      await api.setConsent(token, purpose, granted, PRIVACY_POLICY_VERSION);
    } catch (error) {
      setConsents((was) => ({ ...was, [purpose]: !granted }));
      setProblem(explain(error));
    }
  };

  // With no support number yet, both buttons open the in-app chat.
  const contact = (how: 'whatsapp' | 'call') => {
    if (!SUPPORT_PHONE) return go('helpChat');
    const digits = SUPPORT_PHONE.replace(/[^\d]/g, '');
    void Linking.openURL(
      how === 'whatsapp' ? `https://wa.me/${digits}` : `tel:+${digits}`,
    );
  };

  const requestData = async (kind: 'access' | 'deletion') => {
    if (!token) return;
    setDataBusy(true);
    try {
      await api.requestData(token, kind);
      setDataKind(kind);
      go('dataDone');
    } catch (error) {
      setProblem(explain(error));
    } finally {
      setDataBusy(false);
    }
  };

  const openNotices = async () => {
    go('notices');
    if (!token || unread === 0) return;
    try {
      const result = await api.markNotificationsRead(token);
      setUnread(result.unread);
      setNotices((items) => items.map((item) => ({ ...item, read: true })));
    } catch (error) {
      setProblem(explain(error));
    }
  };

  const signOut = async () => {
    if (!token) return;
    setSigningOut(true);
    try {
      await api.signOut(token);
    } catch {
      // Ending the session on this phone matters more than telling the server.
    }
    await storage.remove(SESSION_KEY);
    saveToAccount(null);
    setToken(null);
    setAccount(null);
    setCheckIn(null);
    setNotices([]);
    setUnread(0);
    setHistory([]);
    setBasket(null);
    setList(null);
    setOrder(null);
    setSigningOut(false);
    setPlace('signIn');
  };

  const homeActions: HomeAction[] = [
    { icon: 'scan', label: t('shopper.tab.scan'), onPress: () => go('scan') },
    {
      icon: 'list',
      label: t('shopper.list.title'),
      onPress: () => go('list'),
    },
    {
      icon: 'phone',
      label: t('shopper.bills.title'),
      onPress: () => go('bills'),
    },
  ];
  const topOffer = brandOffers[0];

  const listCard = (
    <Panel>
      <Row
        icon="list"
        title={
          list?.items.length
            ? t('shopper.list.summary', { count: list.items.length })
            : t('shopper.list.title')
        }
        detail={
          list?.estimate
            ? t('shopper.list.earns', { count: list.estimate.points })
            : t('shopper.list.plan')
        }
        note={t('shopper.list.open')}
        onPress={() => go('list')}
      />
    </Panel>
  );

  const banner = update ? (
    <Pressable
      accessibilityRole="link"
      onPress={() => void Linking.openURL(update.url)}
    >
      <Notice>{t('shopper.update', { version: update.version })}</Notice>
    </Pressable>
  ) : null;

  const screen = (() => {
    if (place === 'language')
      return <Language onBack={() => go(languageBack)} />;
    if (!account || !token) {
      if (place === 'code')
        return (
          <EnterCode
            phone={phone}
            onBack={() => go('signIn')}
            onSubmit={(code) => void signIn(code)}
            onResend={() => void sendCode()}
            problem={signInProblem}
            busy={signInBusy}
          />
        );
      return (
        <SignIn
          phone={phone}
          setPhone={setPhone}
          onSend={() => void sendCode()}
          onLanguage={() => {
            setLanguageBack('signIn');
            go('language');
          }}
          problem={signInProblem}
          busy={signInBusy || restoring}
          testVersion={testVersion}
        />
      );
    }
    switch (place) {
      case 'checkIn':
        return (
          <CheckIn
            state={checkIn}
            busy={checkingIn}
            onCheckIn={() => void doCheckIn()}
            onBack={back}
          />
        );
      case 'notices':
        return (
          <Notices
            items={notices}
            loading={false}
            onBack={back}
            onOpen={() => go('points')}
          />
        );
      case 'points':
        return (
          <Points
            balance={account.points}
            entries={history}
            stores={stores}
            loading={loading}
            onBack={back}
            onOpen={(next) => {
              setEntry(next);
              go('pointsDetail');
            }}
          />
        );
      case 'pointsDetail':
        return entry ? (
          <PointsDetail
            entry={entry}
            storeName={entry.storeId ? stores[entry.storeId] : undefined}
            onWrong={() => go('helpChat')}
            onBack={back}
          />
        ) : null;
      case 'scan':
        return (
          <Scan
            busy={scanBusy}
            problem={scanProblem}
            onScanned={(payload) => {
              setScanned(payload);
              setScanProblem(null);
              go('saleChoice');
            }}
            onRetry={() => setScanProblem(null)}
            onClose={() => go('home')}
            onPhone={() => go('giveNumber')}
          />
        );
      case 'giveNumber':
        return <GiveNumber phone={account.phone} onDone={back} />;
      case 'saleChoice':
        return (
          <SaleChoice
            points={account.points}
            pinSet={pinSet}
            busy={scanBusy}
            problem={scanProblem}
            onEarn={() => scanned && void claim(scanned)}
            onPay={(pin) => void payAtTill(pin)}
            onSetPin={() => go('pin')}
            onCancel={() => go('home')}
          />
        );
      case 'paidDone':
        return paid ? (
          <PaidWithPoints
            storeName={paid.storeName}
            pointsRedeemed={paid.pointsRedeemed}
            amountDueKobo={paid.amountDueKobo}
            balance={account.points}
            onHome={() => go('home')}
          />
        ) : null;
      case 'orderPay':
        return (
          <OrderPay
            payment={payment}
            onPaid={() => go('order')}
            onBack={back}
          />
        );
      case 'terms':
        return (
          <Terms
            onOpen={(which) =>
              void Linking.openURL(
                which === 'terms' ? TERMS_URL : PRIVACY_POLICY_URL,
              )
            }
            onBack={back}
          />
        );
      case 'scanDone':
        return claimed ? (
          <ScanDone {...claimed} onHome={() => go('home')} />
        ) : null;
      case 'shops':
      case 'pickShop':
        return (
          <Shops
            stores={storeList}
            loading={loading}
            me={me}
            title={
              place === 'pickShop' && pickFor === 'price'
                ? t('shopper.list.priceAt')
                : place === 'pickShop'
                  ? t('shopper.list.pickShop')
                  : t('shopper.shops.title')
            }
            action={
              place === 'pickShop'
                ? t('shopper.list.choose')
                : t('shopper.shops.open')
            }
            onBack={place === 'pickShop' ? back : undefined}
            onOpen={(store) =>
              void (place !== 'pickShop'
                ? openShop(store)
                : pickFor === 'price'
                  ? priceListAt(store)
                  : orderListAt(store))
            }
          />
        );
      case 'shop':
        return shop ? (
          <Shop
            shop={shop}
            offers={offers}
            loading={loading}
            basket={basket}
            onSearch={(words) => void searchShop(words)}
            onQuantity={changeBasket}
            onBasket={() => go('basket')}
            onBack={back}
          />
        ) : null;
      case 'basket':
        return basket ? (
          <Cart
            basket={basket}
            busy={placing}
            points={account.points}
            pinSet={pinSet}
            problem={placeProblem}
            onPlace={(payWith, pin) => void placeOrder(payWith, pin)}
            onSetPin={() => go('pin')}
            onBack={back}
          />
        ) : null;
      case 'orderPlaced':
        return order ? (
          <OrderPlaced
            order={order}
            paidWithPoints={orderPaidWithPoints}
            onPay={() => void openPayment()}
            onOpen={() => go('order')}
          />
        ) : null;
      case 'order':
        return order ? (
          <OrderStatus
            order={order}
            cancelling={cancelling}
            onCancel={() => void cancelOrder()}
            onDirections={() => void directions()}
            onBack={back}
          />
        ) : null;
      case 'orderCancelled':
        return order ? (
          <OrderCancelled order={order} onHome={() => go('home')} />
        ) : null;
      case 'orders':
        return (
          <Orders
            orders={orders}
            loading={loading}
            onOpen={(next) => {
              setOrder(next);
              go('order');
            }}
            onBack={back}
          />
        );
      case 'list':
        return (
          <List
            list={list}
            shop={listShop}
            onChangeShop={() => {
              setPickFor('price');
              go('pickShop');
            }}
            results={results}
            loading={loading && !list}
            busy={listBusy}
            onSearch={(words) => void searchProducts(words)}
            onQuantity={(product, quantity) =>
              void changeList(product, quantity)
            }
            onWalkIn={() => go('walkIn')}
            onOrder={() => {
              if (listShop)
                return void orderListAt({
                  id: listShop.id,
                  name: listShop.name,
                  area: '',
                  landmark: '',
                  distanceM: null,
                  location: null,
                });
              setPickFor('order');
              go('pickShop');
            }}
            onBack={back}
          />
        );
      case 'walkIn':
        return list ? (
          <WalkIn
            list={list}
            shopName={listShop?.name ?? null}
            onScan={() => go('scan')}
            onBack={back}
          />
        ) : null;
      case 'offers':
        return (
          <Offers
            offers={brandOffers}
            loading={loading}
            onOpen={(next) => {
              setOffer(next);
              go('offer');
            }}
          />
        );
      case 'offer':
        return offer ? (
          <OfferDetail
            offer={offer}
            shopNames={storeList
              .filter((s) => offer.storeIds.includes(s.id))
              .map((s) => s.name)}
            onShops={() => go('shops')}
            onBack={back}
          />
        ) : null;
      case 'bills':
        return (
          <Bills
            kind={billKind}
            setKind={setBillKind}
            billers={billers}
            points={account.points}
            pinSet={pinSet}
            ownPhone={account.phone}
            busy={billBusy}
            problem={billProblem}
            onBuy={(request) => void buyBill(request)}
            onSetPin={() => go('pin')}
            onBack={back}
          />
        );
      case 'billDone':
        return bill ? (
          <BillDone purchase={bill} onHome={() => go('home')} />
        ) : null;
      case 'pin':
        return (
          <Pin
            pinSet={pinSet}
            busy={pinBusy}
            problem={pinProblem}
            onSave={(pin, current) => void savePin(pin, current)}
            onBack={back}
          />
        );
      case 'help':
        return (
          <Help
            onChat={() => go('helpChat')}
            onWhatsApp={() => contact('whatsapp')}
            onCall={() => contact('call')}
            onAnswer={(q) => {
              setQuestion(q);
              go('helpAnswer');
            }}
            onBack={back}
          />
        );
      case 'helpAnswer':
        return (
          <HelpAnswer
            question={question}
            onChat={() => go('helpChat')}
            onBack={back}
          />
        );
      case 'helpChat':
        return (
          <HelpChat
            ticket={ticket}
            busy={chatBusy}
            onSend={(text) => void sendHelp(text)}
            onBack={back}
          />
        );
      case 'yourData':
        return (
          <Privacy
            consents={consents}
            onConsent={(purpose, granted) => void setConsent(purpose, granted)}
            points={account.points}
            busy={dataBusy}
            onDownload={() => void requestData('access')}
            onDelete={() => void requestData('deletion')}
            onBack={back}
          />
        );
      case 'dataDone':
        return <DataDone kind={dataKind} onBack={() => go('me')} />;
      case 'me':
        return (
          <Me
            account={account}
            links={[
              {
                icon: 'bag',
                title: t('shopper.orders.title'),
                detail: t('shopper.orders.detail'),
                action: t('shopper.orders.open'),
                onPress: () => go('orders'),
              },
              {
                icon: 'lock',
                title: t('shopper.pin.row'),
                detail: t('shopper.pin.rowDetail'),
                action: t('shopper.me.change'),
                onPress: () => go('pin'),
              },
              {
                icon: 'shield',
                title: t('shopper.data.title'),
                detail: t('shopper.data.rowDetail'),
                action: t('shopper.orders.open'),
                onPress: () => go('yourData'),
              },
              {
                icon: 'doc',
                title: t('shopper.terms.title'),
                detail: t('shopper.terms.rowDetail'),
                action: t('shopper.orders.open'),
                onPress: () => go('terms'),
              },
              {
                icon: 'chat',
                title: t('shopper.help.title'),
                detail: t('shopper.help.rowDetail'),
                action: t('shopper.orders.open'),
                onPress: () => go('help'),
              },
            ]}
            onLanguage={() => {
              setLanguageBack('me');
              go('language');
            }}
            onSignOut={() => void signOut()}
            signingOut={signingOut}
          />
        );
      default:
        return (
          <Home
            account={account}
            checkIn={checkIn}
            checkingIn={checkingIn}
            unread={unread}
            onCheckIn={() => void doCheckIn()}
            onRules={() => go('checkIn')}
            onPoints={() => go('points')}
            onNotices={() => void openNotices()}
            actions={homeActions}
            banner={banner}
            after={
              <>
                {listCard}
                {topOffer ? (
                  <OfferCard
                    offer={topOffer}
                    onPress={() => {
                      setOffer(topOffer);
                      go('offer');
                    }}
                  />
                ) : null}
              </>
            }
          />
        );
    }
  })();

  const signedIn = Boolean(account && token);
  const showTabs = signedIn && isTab(place) && place !== 'scan';
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      {testVersion ? (
        <View style={styles.testBar}>
          <Text style={styles.testText}>{t('shopper.test.bar')}</Text>
        </View>
      ) : null}
      {problem ? (
        <Pressable onPress={() => setProblem(null)} style={styles.problem}>
          <Notice>{problem}</Notice>
        </Pressable>
      ) : null}
      <View style={styles.main}>{screen}</View>
      {showTabs ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((tab) => {
            const on = place === tab.place;
            return (
              <Pressable
                key={tab.place}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                onPress={() => go(tab.place)}
                style={styles.tab}
              >
                <Icon
                  name={tab.icon}
                  size={22}
                  tint={on ? color.blue : color.muted}
                />
                <Text style={[styles.tabText, on && styles.tabOn]}>
                  {t(tab.key)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.white },
  main: { flex: 1 },
  testBar: { backgroundColor: '#FFF4D6', paddingVertical: 4 },
  testText: {
    ...fontStyle('text', 700),
    textAlign: 'center',
    fontSize: 11,
    color: '#7A5600',
  },
  problem: { paddingHorizontal: 20, paddingTop: 8 },
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: color.line,
    backgroundColor: color.white,
    paddingVertical: 8,
  },
  tab: { flex: 1, alignItems: 'center', gap: 2, minHeight: 44 },
  tabText: { ...fontStyle('text', 700), fontSize: 11, color: color.muted },
  tabOn: { color: color.blue },
});
