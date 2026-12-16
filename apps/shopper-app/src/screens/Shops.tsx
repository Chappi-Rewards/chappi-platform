import { useState } from 'react';
import { Button, useT } from '../../../../packages/mobile-core/src/index.js';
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

// The shops list. Picking a shop for the shopping list uses the same screen with its own title.
export function Shops({
  stores,
  loading,
  title,
  action,
  onBack,
  onOpen,
}: {
  stores: StoreInfo[];
  loading: boolean;
  title: string;
  action: string;
  onBack?: () => void;
  onOpen: (store: StoreInfo) => void;
}) {
  const t = useT();
  return (
    <Screen title={title} onBack={onBack}>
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
