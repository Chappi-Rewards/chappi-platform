import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  apiMode,
  createApi,
  type ChappiApi,
} from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import {
  I18nProvider,
  color,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import { placeSampleOrders } from './demo.js';
import { Orders, type Order } from './orders.js';
import { Products, type Offer, type Product } from './products.js';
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
import { Till } from './till.js';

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
  | 'newProduct';
const TABS: {
  place: Place;
  key: 'merchant.tab.home' | 'merchant.tab.till' | 'merchant.tab.orders';
}[] = [
  { place: 'home', key: 'merchant.tab.home' },
  { place: 'till', key: 'merchant.tab.till' },
  { place: 'orders', key: 'merchant.tab.orders' },
];

export interface AppConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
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
  const translator = useMemo(() => new Translator(), []);
  return (
    <I18nProvider translator={translator}>
      <Shell config={config} start={start} />
    </I18nProvider>
  );
}

function Shell({ config, start }: { config: AppConfig; start: Place }) {
  const t = useT();
  const { session, actAsShopper } = useMemo(() => {
    const holder: { session?: Session; shopper: boolean } = { shopper: false };
    const api = makeApi(config, () =>
      holder.shopper ? 'mock-shopper' : (holder.session?.token ?? null),
    );
    holder.session = new Session(api, config.newId);
    return {
      session: holder.session,
      actAsShopper: (on: boolean) => (holder.shopper = on),
    };
  }, [config]);
  const [place, setPlace] = useState<Place>(start);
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
  const products = useMemo(
    () => new Products(session.api, storeId, config.newId),
    [storeId],
  );

  const signedIn = async () => {
    if (apiMode(config.mode) === 'mock' && session.storeId)
      await placeSampleOrders(
        session.api,
        session.storeId,
        actAsShopper,
        config.newId,
      );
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

  const openTill = () => {
    const storeId = session.storeId;
    if (storeId) setTill(new Till(session.api, storeId, config.newId));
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
            onSignOut={() => {
              session.signOut();
              setPlace('signIn');
            }}
          />
        );
      case 'till':
        return till ? (
          <TillScreen till={till} onRecorded={() => setPlace('saleQr')} />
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

  const tabbed = place === 'home' || place === 'till' || place === 'orders';
  return (
    <View style={styles.app}>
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
