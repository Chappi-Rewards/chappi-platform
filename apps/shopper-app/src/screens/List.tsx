import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  Button,
  color,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatNaira } from '../../../../packages/i18n/src/index.mjs';
import type { Product, ShoppingList } from '../api.js';
import { Icon } from '../icons.js';
import {
  Body,
  Display,
  IconTile,
  ItemRow,
  Panel,
  Screen,
  SearchBox,
  Stepper,
} from '../ui.js';

export function List({
  list,
  results,
  loading,
  busy,
  onSearch,
  onQuantity,
  onWalkIn,
  onOrder,
  onBack,
}: {
  list: ShoppingList | null;
  results: Product[];
  loading: boolean;
  busy: boolean;
  onSearch: (words: string) => void;
  onQuantity: (product: Pick<Product, 'id' | 'name'>, quantity: number) => void;
  onWalkIn: () => void;
  onOrder: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [words, setWords] = useState('');
  const items = list?.items ?? [];
  const has = (id: string) => items.find((i) => i.id === id)?.quantity ?? 0;
  return (
    <Screen
      title={t('shopper.list.title')}
      onBack={onBack}
      footer={
        items.length ? (
          <View style={styles.pair}>
            <View style={styles.half}>
              <Button
                label={t('shopper.list.walkIn')}
                onPress={onWalkIn}
                kind="quiet"
                fullWidth
              />
            </View>
            <View style={styles.half}>
              <Button
                label={t('shopper.list.order')}
                onPress={onOrder}
                fullWidth
              />
            </View>
          </View>
        ) : null
      }
    >
      <Body small strong>
        {t('shopper.list.add')}
      </Body>
      <SearchBox
        value={words}
        onChange={setWords}
        onSubmit={() => onSearch(words)}
        placeholder={t('shopper.list.search')}
      />
      {results.map((product) => (
        <ItemRow
          key={`r-${product.id}`}
          leading={<IconTile icon="plus" />}
          title={product.name}
        >
          <Stepper
            quantity={has(product.id)}
            onChange={(quantity) => onQuantity(product, quantity)}
            addLabel={t('shopper.shop.add')}
            name={product.name}
            disabled={busy}
          />
        </ItemRow>
      ))}
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : items.length === 0 ? (
        <Body muted>{t('shopper.list.empty')}</Body>
      ) : (
        <View>
          {items.map((item) => (
            <ItemRow
              key={item.id}
              title={item.name}
              detail={
                item.available
                  ? t('shopper.list.from', {
                      amount: formatNaira(item.priceKobo),
                    })
                  : t('shopper.list.notNearby')
              }
            >
              <Stepper
                quantity={item.quantity}
                onChange={(quantity) => onQuantity(item, quantity)}
                addLabel={t('shopper.shop.add')}
                name={item.name}
                disabled={busy}
              />
            </ItemRow>
          ))}
        </View>
      )}
      {list?.estimate ? (
        <Panel tint>
          <Body small muted>
            {t('shopper.list.about', {
              amount: formatNaira(list.estimate.totalKobo),
            })}
          </Body>
          <Display size={22}>
            {t('shopper.list.earns', { count: list.estimate.points })}
          </Display>
          <Body small muted>
            {t('shopper.list.estimateNote')}
          </Body>
        </Panel>
      ) : null}
    </Screen>
  );
}

// Walking in: tick each item as it goes in the basket, then scan the sale QR at the till.
export function WalkIn({
  list,
  onScan,
  onBack,
}: {
  list: ShoppingList;
  onScan: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setTicked((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <Screen
      title={t('shopper.list.walkInTitle')}
      onBack={onBack}
      footer={
        <>
          {list.estimate ? (
            <Body small>
              {t('shopper.list.scanToEarn', { count: list.estimate.points })}
            </Body>
          ) : null}
          <Button label={t('shopper.list.scan')} onPress={onScan} fullWidth />
        </>
      }
    >
      <Panel tint>
        <Body strong>
          {t('shopper.list.inBasket', {
            done: ticked.size,
            total: list.items.length,
          })}
        </Body>
        <Body small muted>
          {t('shopper.list.tick')}
        </Body>
      </Panel>
      <View>
        {list.items.map((item) => {
          const on = ticked.has(item.id);
          return (
            <ItemRow
              key={item.id}
              title={item.name}
              detail={t('shopper.list.quantity', { count: item.quantity })}
              struck={on}
              leading={
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={item.name}
                  onPress={() => toggle(item.id)}
                  style={[styles.box, on && styles.boxOn]}
                >
                  {on ? (
                    <Icon name="check" size={18} tint={color.white} />
                  ) : null}
                </Pressable>
              }
            />
          );
        })}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', gap: space[3] },
  half: { flex: 1 },
  box: {
    width: 28,
    height: 28,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: color.blue,
    alignItems: 'center',
    justifyContent: 'center',
    margin: 8,
  },
  boxOn: { backgroundColor: color.blue },
});
