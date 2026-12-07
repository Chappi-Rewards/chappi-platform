import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  apiMode,
  createApi,
  type ChappiApi,
} from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import {
  MemoryStore,
  OfflineCache,
  type KeyValueStore,
} from '../../../packages/mobile-core/src/offline.js';
import {
  I18nProvider,
  SyncBadge,
  color,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import { placeSampleOrders, placeSampleRestock } from './demo.js';
import { Orders, type Order } from './orders.js';
import { Products, type Offer, type Product } from './products.js';
import { allArrived, Restock, type RestockOrder } from './restock.js';
import {
  Wallet,
  type CreditApplication,
  type PayoutAccount,
  type Statement,
} from './wallet.js';
import {
  ApplyCredit,
  CreditDecision,
  CreditScreen,
  type CreditType,
} from './screens/Credit.js';
import {
  AccountSaved,
  PayoutAccountScreen,
  PayoutsScreen,
  StatementScreen,
  StatementsScreen,
  WalletScreen,
} from './screens/Wallet.js';
import { Home } from './screens/Home.js';
import {
  DeclineOrder,
  HandedOver,
  HandOver,
  ItemOut,
  OrdersScreen,
  type OrderMove,
} from './screens/Orders.js';
import {
  ConfirmDelivery,
  DeliveryDone,
  DeliveryIssue,
  RestockScreen,
  SupplierCatalogue,
} from './screens/Restock.js';
import {
  AddProduct,
  NewProductForm,
  ProductEdit,
  ProductsScreen,
} from './screens/Products.js';
import { SaleDone } from './screens/SaleDone.js';
import { CustomerPhone, SaleQr } from './screens/SaleQr.js';
import { EnterCode, SignIn } from './screens/SignIn.js';
import { TillScreen } from './screens/Till.js';
import { Session } from './session.js';
import { Bills, type BillPurchase } from './bills.js';
import { Support } from './support.js';
import { Alerts } from './alerts.js';
import { AlertsScreen } from './screens/Alerts.js';
import { LanguageScreen, MeScreen, ShopDetails } from './screens/Me.js';
import { BillDone, BillsScreen } from './screens/Bills.js';
import {
  HelpAnswer,
  HelpScreen,
  SupportChat,
  type Question,
} from './screens/Help.js';
import {
  SalesSync,
  SYNC_RETRY_MS,
  type AwaitingCode,
  type SyncState,
} from './sync.js';
import { Till, type Offer as TillOffer } from './till.js';
import {
  OfflineCode,
  OfflineSales,
  SaveOffline,
  SyncDone,
} from './screens/Offline.js';

export type Place =
  | 'signIn'
  | 'code'
  | 'home'
  | 'till'
  | 'saleQr'
  | 'customerPhone'
  | 'saleDone'
  | 'orders'
  | OrderMove
  | 'handedOver'
  | 'products'
  | 'productEdit'
  | 'addProduct'
  | 'newProduct'
  | 'restock'
  | 'supplier'
  | 'delivery'
  | 'deliveryIssue'
  | 'deliveryDone'
  | 'wallet'
  | 'payouts'
  | 'statements'
  | 'statement'
  | 'account'
  | 'accountSaved'
  | 'credit'
  | 'applyCredit'
  | 'creditDecision'
  | 'saveOffline'
  | 'offlineSales'
  | 'syncDone'
  | 'offlineCode'
  | 'bills'
  | 'billDone'
  | 'help'
  | 'helpAnswer'
  | 'supportChat'
  | 'me'
  | 'shop'
  | 'language'
  | 'alerts';
const TABS: {
  place: Place;
  key:
    | 'merchant.tab.home'
    | 'merchant.tab.till'
    | 'merchant.tab.orders'
    | 'merchant.tab.restock'
    | 'merchant.tab.wallet';
}[] = [
  { place: 'home', key: 'merchant.tab.home' },
  { place: 'till', key: 'merchant.tab.till' },
  { place: 'orders', key: 'merchant.tab.orders' },
  { place: 'restock', key: 'merchant.tab.restock' },
  { place: 'wallet', key: 'merchant.tab.wallet' },
];

// Where Back goes from each screen that is not a tab. Tabs and sign-in have no parent; the
// type makes every other screen name one.
type Inner = Exclude<
  Place,
  'signIn' | 'home' | 'till' | 'orders' | 'restock' | 'wallet'
>;
const PARENT: Record<Inner, Place> = {
  code: 'signIn',
  saleQr: 'till',
  customerPhone: 'saleQr',
  saleDone: 'home',
  decline: 'orders',
  itemOut: 'orders',
  handover: 'orders',
  handedOver: 'orders',
  products: 'home',
  productEdit: 'products',
  addProduct: 'products',
  newProduct: 'addProduct',
  supplier: 'restock',
  delivery: 'restock',
  deliveryIssue: 'delivery',
  deliveryDone: 'restock',
  payouts: 'wallet',
  statements: 'wallet',
  statement: 'statements',
  account: 'wallet',
  accountSaved: 'wallet',
  credit: 'wallet',
  applyCredit: 'credit',
  creditDecision: 'credit',
  bills: 'wallet',
  billDone: 'wallet',
  saveOffline: 'till',
  offlineSales: 'home',
  syncDone: 'home',
  offlineCode: 'syncDone',
  me: 'home',
  shop: 'me',
  language: 'me',
  help: 'me',
  helpAnswer: 'help',
  supportChat: 'help',
  alerts: 'home',
};

export interface AppConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
  // Where the phone keeps offline sales and the offers copy; memory only when not given.
  store?: KeyValueStore;
}

// Builds the API client the app talks to. In mock mode the whole API runs inside the app,
// so the app works in Expo Go with no server.
export function makeApi(
  config: AppConfig,
  token: () => string | null,
): ChappiApi {
  return createApi({
    mode: apiMode(config.mode),
    baseUrl: config.baseUrl,
    token,
    newKey: config.newId,
  });
}

export function App({
  config,
  start = 'signIn',
}: {
  config: AppConfig;
  start?: Place;
}) {
  // The language is kept on the phone and, once signed in, saved to the account so it
  // follows the owner to any device.
  const { translator, saveToAccount } = useMemo(() => {
    const store = config.store ?? new MemoryStore();
    const account: { save: ((code: string) => Promise<void>) | null } = {
      save: null,
    };
    const translator = new Translator(undefined, {
      load: () => store.get('language'),
      save: async (code) => {
        await store.set('language', code);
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
  }, [config]);
  return (
    <I18nProvider translator={translator}>
      <Shell config={config} start={start} saveToAccount={saveToAccount} />
    </I18nProvider>
  );
}

function Shell({
  config,
  start,
  saveToAccount,
}: {
  config: AppConfig;
  start: Place;
  saveToAccount: (save: ((code: string) => Promise<void>) | null) => void;
}) {
  const t = useT();
  const { session, actAs } = useMemo(() => {
    const holder: { session?: Session; as: string | null } = { as: null };
    const api = makeApi(
      config,
      () => holder.as ?? holder.session?.token ?? null,
    );
    holder.session = new Session(api, config.newId);
    return {
      session: holder.session,
      actAs: (token: string | null) => {
        holder.as = token;
      },
    };
  }, [config]);
  const [place, setPlace] = useState<Place>(start);
  const phoneStore = useMemo(() => config.store ?? new MemoryStore(), [config]);
  const [till, setTill] = useState<Till | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const storeId = session.storeId ?? '';
  const orders = useMemo(
    () => new Orders(session.api, storeId, config.newId),
    [storeId],
  );
  const restock = useMemo(
    () => new Restock(session.api, storeId, config.newId),
    [storeId],
  );
  const [delivery, setDelivery] = useState<RestockOrder | null>(null);
  const wallet = useMemo(
    () => new Wallet(session.api, storeId, config.newId),
    [storeId],
  );
  const [statement, setStatement] = useState<Statement | null>(null);
  const [account, setAccount] = useState<PayoutAccount | null>(null);
  const [creditType, setCreditType] = useState<CreditType>('stock');
  const [decision, setDecision] = useState<CreditApplication | null>(null);
  const confirmDelivery = async (received: Record<string, number>) => {
    const done = await restock.confirmDelivery(delivery!.id, received);
    if (!done) return;
    setDelivery(done);
    setPlace('deliveryDone');
  };
  const products = useMemo(
    () => new Products(session.api, storeId, config.newId),
    [storeId],
  );

  const signedIn = async () => {
    if (apiMode(config.mode) === 'mock' && session.storeId) {
      await placeSampleOrders(
        session.api,
        session.storeId,
        actAs,
        config.newId,
      );
      await placeSampleRestock(
        session.api,
        session.storeId,
        actAs,
        config.newId,
      );
    }
    setPlace('home');
  };
  const moveOrder = (o: Order, move: OrderMove) => {
    setOrder(o);
    setPlace(move);
  };
  const editOffer = (o: Offer) => {
    setOffer(o);
    setProduct(o.product);
    setPlace('productEdit');
  };

  const sync = useMemo(
    () => new SalesSync(session.api, storeId, phoneStore, config.newId),
    [storeId],
  );
  const [syncState, setSyncState] = useState<SyncState>(sync.state);
  const [awaiting, setAwaiting] = useState<AwaitingCode | null>(null);
  const bills = useMemo(
    () => new Bills(session.api, storeId, config.newId),
    [storeId],
  );
  const support = useMemo(
    () => new Support(session.api, storeId, config.newId),
    [storeId],
  );
  const [purchase, setPurchase] = useState<BillPurchase | null>(null);
  const [question, setQuestion] = useState<Question>('payout');
  const alerts = useMemo(
    () => new Alerts(session.api, storeId, sync, config.newId),
    [sync],
  );
  useEffect(() => {
    saveToAccount(
      storeId
        ? async (language) => {
            await session.api.PUT('/v1/me/language', {
              params: { header: { 'Idempotency-Key': config.newId() } },
              body: { language },
            });
          }
        : null,
    );
  }, [storeId]);
  // Sales saved offline are sent at sign-in, after each sale and every retry interval while any wait.
  useEffect(() => {
    if (!storeId) return;
    const stop = sync.subscribe(() => setSyncState(sync.state));
    void sync.refresh().then(async () => {
      if (sync.state.pending > 0) await sync.sync();
    });
    const timer = setInterval(() => {
      if (sync.state.pending > 0 && !sync.state.syncing) void sync.sync();
    }, SYNC_RETRY_MS);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [sync]);
  const openTill = () => {
    const storeId = session.storeId;
    if (storeId)
      setTill(
        new Till(
          session.api,
          storeId,
          config.newId,
          new OfflineCache<TillOffer[]>(phoneStore, `offers:${storeId}`),
        ),
      );
    setPlace('till');
  };
  const nextSale = () => {
    till?.clear();
    setPlace('till');
  };

  const screen = (() => {
    switch (place) {
      case 'signIn':
        return <SignIn session={session} onSent={() => setPlace('code')} />;
      case 'code':
        return (
          <EnterCode
            session={session}
            onSignedIn={signedIn}
            onBack={() => setPlace('signIn')}
          />
        );
      case 'home':
        return (
          <Home
            api={session.api}
            storeId={session.storeId!}
            firstName={session.me?.name.split(' ')[0] ?? ''}
            onNewSale={openTill}
            onProducts={() => setPlace('products')}
            notice={notice}
            onMe={() => setPlace('me')}
            onAlerts={() => setPlace('alerts')}
          />
        );
      case 'till':
        return till ? (
          <TillScreen
            till={till}
            onRecorded={() => {
              setPlace('saleQr');
              if (sync.state.pending > 0) void sync.sync();
            }}
            onOffline={() => setPlace('saveOffline')}
          />
        ) : null;
      case 'saleQr':
        return (
          <SaleQr
            till={till!}
            onVerified={() => setPlace('saleDone')}
            onUsePhone={() => setPlace('customerPhone')}
            onFinish={() => setPlace('saleDone')}
          />
        );
      case 'customerPhone':
        return (
          <CustomerPhone till={till!} onVerified={() => setPlace('saleDone')} />
        );
      case 'saleDone':
        return <SaleDone sale={till!.sale!} onNewSale={nextSale} />;
      case 'orders':
        return <OrdersScreen orders={orders} onMove={moveOrder} />;
      case 'decline':
        return (
          <DeclineOrder
            orders={orders}
            order={order!}
            onDone={() => setPlace('orders')}
          />
        );
      case 'itemOut':
        return (
          <ItemOut
            orders={orders}
            order={order!}
            onDone={() => setPlace('orders')}
          />
        );
      case 'handover':
        return (
          <HandOver
            orders={orders}
            order={order!}
            onDone={(done) => {
              setOrder(done);
              setPlace('handedOver');
            }}
          />
        );
      case 'restock':
        return (
          <RestockScreen
            restock={restock}
            onOpen={(s) => {
              restock.supplier = s;
              setPlace('supplier');
            }}
            onConfirm={(o) => {
              setDelivery(o);
              setPlace('delivery');
            }}
          />
        );
      case 'supplier':
        return (
          <SupplierCatalogue
            restock={restock}
            onSent={() => setPlace('restock')}
          />
        );
      case 'delivery':
        return (
          <ConfirmDelivery
            order={delivery!}
            onAllArrived={() => confirmDelivery(allArrived(delivery!))}
            onIssue={() => setPlace('deliveryIssue')}
          />
        );
      case 'deliveryIssue':
        return <DeliveryIssue order={delivery!} onConfirm={confirmDelivery} />;
      case 'deliveryDone':
        return (
          <DeliveryDone order={delivery!} onBack={() => setPlace('restock')} />
        );
      case 'wallet':
        return (
          <WalletScreen
            wallet={wallet}
            onPayouts={() => setPlace('payouts')}
            onStatements={() => setPlace('statements')}
            onAccount={() => setPlace('account')}
            onCredit={() => setPlace('credit')}
            onBills={() => setPlace('bills')}
          />
        );
      case 'payouts':
        return <PayoutsScreen wallet={wallet} />;
      case 'statements':
        return (
          <StatementsScreen
            wallet={wallet}
            onOpen={(s) => {
              setStatement(s);
              setPlace('statement');
            }}
          />
        );
      case 'statement':
        return <StatementScreen statement={statement!} />;
      case 'account':
        return (
          <PayoutAccountScreen
            wallet={wallet}
            onSaved={(a) => {
              setAccount(a);
              setPlace('accountSaved');
            }}
          />
        );
      case 'accountSaved':
        return (
          <AccountSaved account={account!} onDone={() => setPlace('wallet')} />
        );
      case 'credit':
        return (
          <CreditScreen
            wallet={wallet}
            onApply={(type) => {
              setCreditType(type);
              setPlace('applyCredit');
            }}
          />
        );
      case 'applyCredit':
        return (
          <ApplyCredit
            wallet={wallet}
            type={creditType}
            suppliers={() => restock.suppliers()}
            onDecided={(a) => {
              setDecision(a);
              setPlace('creditDecision');
            }}
          />
        );
      case 'creditDecision':
        return (
          <CreditDecision
            application={decision!}
            onDone={() => setPlace('credit')}
          />
        );
      case 'handedOver':
        return <HandedOver order={order!} onBack={() => setPlace('orders')} />;
      case 'products':
        return (
          <ProductsScreen
            products={products}
            onOpen={editOffer}
            onAdd={() => setPlace('addProduct')}
          />
        );
      case 'productEdit':
        return (
          <ProductEdit
            products={products}
            product={product!}
            offer={offer}
            onSaved={() => setPlace('products')}
          />
        );
      case 'addProduct':
        return (
          <AddProduct
            products={products}
            onPick={(p) => {
              setOffer(null);
              setProduct(p);
              setPlace('productEdit');
            }}
            onNew={() => setPlace('newProduct')}
          />
        );
      case 'me':
        return (
          <MeScreen
            api={session.api}
            storeId={storeId}
            onShop={() => setPlace('shop')}
            onCredit={() => setPlace('credit')}
            onLanguage={() => setPlace('language')}
            onHelp={() => setPlace('help')}
            onSignOut={() => {
              session.signOut();
              setPlace('signIn');
            }}
          />
        );
      case 'shop':
        return (
          <ShopDetails
            api={session.api}
            storeId={storeId}
            onAccount={() => setPlace('account')}
          />
        );
      case 'language':
        return <LanguageScreen />;
      case 'alerts':
        return <AlertsScreen alerts={alerts} onOpen={setPlace} />;
      case 'bills':
        return (
          <BillsScreen
            bills={bills}
            onDone={(p) => {
              setPurchase(p);
              setPlace('billDone');
            }}
          />
        );
      case 'billDone':
        return (
          <BillDone purchase={purchase!} onBack={() => setPlace('wallet')} />
        );
      case 'help':
        return (
          <HelpScreen
            onQuestion={(q) => {
              setQuestion(q);
              setPlace('helpAnswer');
            }}
            onChat={() => setPlace('supportChat')}
          />
        );
      case 'helpAnswer':
        return (
          <HelpAnswer
            question={question}
            onChat={() => setPlace('supportChat')}
          />
        );
      case 'supportChat':
        return <SupportChat support={support} />;
      case 'saveOffline':
        return (
          <SaveOffline
            till={till!}
            sync={sync}
            onSaved={() => setPlace('offlineSales')}
          />
        );
      case 'offlineSales':
        return <OfflineSales sync={sync} onSent={() => setPlace('syncDone')} />;
      case 'syncDone':
        return (
          <SyncDone
            sync={sync}
            onCode={(a) => {
              setAwaiting(a);
              setPlace('offlineCode');
            }}
            onBack={() => setPlace('home')}
          />
        );
      case 'offlineCode':
        return (
          <OfflineCode
            till={new Till(session.api, storeId, config.newId)}
            awaiting={awaiting!}
            onDone={() => {
              sync.codeConfirmed(awaiting!.sale.id);
              setPlace('syncDone');
            }}
          />
        );
      case 'newProduct':
        return (
          <NewProductForm
            products={products}
            onSent={(name) => {
              setNotice(t('merchant.new.sent', { product: name }));
              setPlace('home');
            }}
          />
        );
    }
  })();

  const tabbed = TABS.some((tab) => tab.place === place);
  const parent = (PARENT as Partial<Record<Place, Place>>)[place];
  // The phone's own back button follows the same map; on a tab it leaves the app as usual.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!parent) return false;
      setPlace(parent);
      return true;
    });
    return () => sub.remove();
  }, [parent]);
  return (
    <View style={styles.app}>
      {parent ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setPlace(parent)}
          style={styles.back}
        >
          <Text style={styles.backText}>{t('action.back')}</Text>
        </Pressable>
      ) : null}
      {tabbed && (syncState.pending > 0 || !syncState.online) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('merchant.offline.badge')}
          onPress={() => setPlace('offlineSales')}
          style={styles.badge}
        >
          <SyncBadge {...syncState} />
        </Pressable>
      ) : null}
      <View style={styles.main}>{screen}</View>
      {tabbed ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((tab) => (
            <Pressable
              key={tab.place}
              accessibilityRole="tab"
              accessibilityState={{ selected: place === tab.place }}
              onPress={() => {
                setNotice(null);
                if (tab.place === 'till') openTill();
                else setPlace(tab.place);
              }}
              style={styles.tab}
            >
              <Text
                style={[styles.tabText, place === tab.place && styles.tabOn]}
              >
                {t(tab.key)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: color.white },
  main: { flex: 1 },
  badge: { paddingHorizontal: space[4], paddingTop: space[2] },
  back: {
    minHeight: touchTargetMin,
    justifyContent: 'center',
    paddingHorizontal: space[4],
  },
  backText: { ...textStyle('body-strong'), color: color['blue-deep'] },
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: color.line,
    paddingBottom: space[2],
  },
  tab: {
    flex: 1,
    minHeight: touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: { ...textStyle('small'), color: color.muted },
  tabOn: { ...textStyle('body-strong'), color: color.blue },
});
