import { useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import {
  Button,
  color,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatNaira } from '../../../../packages/i18n/src/index.mjs';
import type { ShopDetail, ShopOffer, StoreInfo } from '../api.js';
import { itemCount, quantityOf, totalKobo, type Basket } from '../basket.js';
import { IconTile } from '../ui.js';
import { Body, ItemRow, Row, Screen, SearchBox, Stepper } from '../ui.js';

type T = ReturnType<typeof useT>;

export function distanceText(metres: number | null, t: T): string | null {
  if (metres === null) return null;
  return metres < 1000
    ? t('shopper.shops.metres', { metres })
    : t('shopper.shops.km', { km: (metres / 1000).toFixed(1) });
}

function where(store: StoreInfo, t: T): string {
  const away = distanceText(store.distanceM, t);
  return [store.area, away].filter(Boolean).join(', ');
}

import { placeOnMap, type Point } from '../map.js';

// A drawn map of the shops, and the shopper when the phone shares its location (design SShops).
function ShopMap({ stores, me }: { stores: StoreInfo[]; me: Point | null }) {
  const t = useT();
  const located = stores.filter((s) => s.location);
  if (!located.length) return null;
  const W = 350;
  const H = 200;
  const all = [...located.map((s) => s.location as Point), ...(me ? [me] : [])];
  const spots = placeOnMap(all, W, H);
  return (
    <View
      accessibilityLabel={t('shopper.shops.map', { count: located.length })}
      style={{ borderRadius: 20, overflow: 'hidden' }}
    >
      <Svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H}>
        <Rect width={W} height={H} fill={color['blue-tint']} />
        <Path
          d={`M0 ${H * 0.62} C ${W * 0.3} ${H * 0.5}, ${W * 0.6} ${H * 0.8}, ${W} ${H * 0.55}`}
          stroke={color.white}
          strokeWidth={14}
          fill="none"
        />
        <Path
          d={`M${W * 0.58} 0 C ${W * 0.5} ${H * 0.4}, ${W * 0.7} ${H * 0.7}, ${W * 0.62} ${H}`}
          stroke={color.white}
          strokeWidth={10}
          fill="none"
        />
        {spots.slice(0, located.length).map((p, i) => (
          <Circle
            key={located[i].id}
            cx={p.x}
            cy={p.y}
            r={11}
            fill={color.yellow}
            stroke={color.white}
            strokeWidth={3}
          />
        ))}
        {me ? (
          <Circle
            cx={spots[spots.length - 1].x}
            cy={spots[spots.length - 1].y}
            r={12}
            fill={color.blue}
            stroke={color.white}
            strokeWidth={3}
          />
        ) : null}
      </Svg>
    </View>
  );
}

// The shops list. Picking a shop for the shopping list uses the same screen with its own title.
export function Shops({
  stores,
  loading,
  title,
  action,
  me,
  onBack,
  onOpen,
}: {
  stores: StoreInfo[];
  loading: boolean;
  title: string;
  action: string;
  me: Point | null;
  onBack?: () => void;
  onOpen: (store: StoreInfo) => void;
}) {
  const t = useT();
  return (
    <Screen title={title} onBack={onBack}>
      {onBack ? null : <ShopMap stores={stores} me={me} />}
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : stores.length === 0 ? (
        <Body muted>{t('shopper.shops.none')}</Body>
      ) : (
        stores.map((store) => (
          <Row
            key={store.id}
            icon="pin"
            title={store.name}
            detail={where(store, t)}
            note={action}
            onPress={() => onOpen(store)}
          />
        ))
      )}
    </Screen>
  );
}

export function Shop({
  shop,
  offers,
  loading,
  basket,
  onSearch,
  onQuantity,
  onBasket,
  onBack,
}: {
  shop: ShopDetail;
  offers: ShopOffer[];
  loading: boolean;
  basket: Basket | null;
  onSearch: (words: string) => void;
  onQuantity: (offer: ShopOffer, quantity: number) => void;
  onBasket: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [words, setWords] = useState('');
  const mine = basket?.storeId === shop.id ? basket : null;
  const count = itemCount(mine);
  return (
    <Screen
      title={shop.name}
      onBack={onBack}
      footer={
        count ? (
          <Button
            label={t('shopper.basket.view', {
              count,
              amount: formatNaira(totalKobo(mine)),
            })}
            onPress={onBasket}
            fullWidth
          />
        ) : null
      }
    >
      <Body small muted>
        {t('shopper.shop.about', {
          place: [shop.area, shop.landmark].filter(Boolean).join(', '),
        })}
      </Body>
      <SearchBox
        value={words}
        onChange={setWords}
        onSubmit={() => onSearch(words)}
        placeholder={t('shopper.shop.search')}
      />
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : offers.length === 0 ? (
        <Body muted>{t('shopper.shop.none')}</Body>
      ) : (
        offers.map((offer) => (
          <ItemRow
            key={offer.productId}
            leading={<IconTile icon="plus" />}
            title={offer.name}
            detail={
              offer.inStock
                ? formatNaira(offer.priceKobo)
                : t('shopper.shop.out', {
                    amount: formatNaira(offer.priceKobo),
                  })
            }
          >
            <Stepper
              quantity={quantityOf(mine, offer.productId)}
              onChange={(quantity) => onQuantity(offer, quantity)}
              addLabel={t('shopper.shop.add')}
              name={offer.name}
              disabled={!offer.inStock}
            />
          </ItemRow>
        ))
      )}
    </Screen>
  );
}
