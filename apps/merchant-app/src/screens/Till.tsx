import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  StateView,
  color,
  radius,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Offer, PaymentMethod, Till } from '../till.js';
import { Body, Screen } from '../ui.js';

const METHODS: PaymentMethod[] = ['cash', 'pos', 'transfer'];
export const METHOD_KEY = {
  cash: 'merchant.pay.cash',
  pos: 'merchant.pay.pos',
  transfer: 'merchant.pay.transfer',
} as const;

export function TillScreen({
  till,
  onRecorded,
  onOffline,
}: {
  till: Till;
  onRecorded: () => void;
  onOffline: () => void;
}) {
  const t = useT();
  const [search, setSearch] = useState('');
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  // The till object holds the basket; this counter re-renders after each change to it.
  const [, setVersion] = useState(0);
  const changed = () => setVersion((v) => v + 1);

  const load = async (words: string) => {
    setFailed(false);
    const found = await till.offers(words);
    if (!found) setFailed(true);
    setOffers(found);
  };
  useEffect(() => {
    void load(search);
  }, [search]);

  const record = async () => {
    setBusy(true);
    const sale = await till.record();
    setBusy(false);
    if (sale === 'offline') onOffline();
    else if (sale) onRecorded();
    else setFailed(true);
  };

  return (
    <Screen
      title={t('merchant.till.title')}
      footer={
        till.items > 0 ? (
          <>
            <Text style={styles.total}>
              {t('merchant.till.total', {
                count: till.items,
                amount: formatNaira(till.totalKobo),
              })}
            </Text>
            <Text style={styles.label}>{t('merchant.till.paidBy')}</Text>
            <View style={styles.methods} accessibilityRole="radiogroup">
              {METHODS.map((m) => (
                <Pressable
                  key={m}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: till.paymentMethod === m }}
                  onPress={() => {
                    till.paymentMethod = m;
                    changed();
                  }}
                  style={[
                    styles.method,
                    till.paymentMethod === m && styles.methodOn,
                  ]}
                >
                  <Text style={styles.methodText}>{t(METHOD_KEY[m])}</Text>
                </Pressable>
              ))}
            </View>
            <Button
              label={t('merchant.till.record', {
                amount: formatNaira(till.totalKobo),
              })}
              onPress={record}
              status={busy ? 'loading' : 'ready'}
              fullWidth
            />
          </>
        ) : (
          <Body muted>{t('merchant.till.empty')}</Body>
        )
      }
    >
      <Field
        label={t('merchant.till.search')}
        value={search}
        onChange={setSearch}
      />
      {!offers ? (
        <StateView
          status={failed ? 'error' : 'loading'}
          onRetry={() => load(search)}
        />
      ) : offers.length === 0 ? (
        <StateView status="empty" />
      ) : (
        offers.map((offer) => {
          const name = `${offer.product.name} ${offer.product.size}`;
          const inCart =
            till.lines.find((l) => l.offer.product.id === offer.product.id)
              ?.quantity ?? 0;
          return (
            <View key={offer.product.id} style={styles.row}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('merchant.till.add', { product: name })}
                onPress={() => {
                  till.add(offer);
                  changed();
                }}
                style={styles.product}
              >
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.label}>
                  {t('merchant.till.priceStock', {
                    price: formatNaira(offer.priceKobo),
                    count: offer.stock,
                  })}
                </Text>
              </Pressable>
              {inCart > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('merchant.till.removeOne', {
                    product: name,
                  })}
                  onPress={() => {
                    till.remove(offer.product.id);
                    changed();
                  }}
                  style={styles.count}
                >
                  <Text style={styles.countText}>{formatCount(inCart)}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  product: { flex: 1, minHeight: touchTargetMin, paddingVertical: space[2] },
  name: { ...textStyle('body-strong'), color: color.ink },
  label: { ...textStyle('small'), color: color.muted },
  count: {
    minWidth: touchTargetMin,
    minHeight: touchTargetMin,
    borderRadius: radius.pill,
    backgroundColor: color.yellow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { ...textStyle('body-strong'), color: color['blue-deep'] },
  total: { ...textStyle('title'), color: color.ink },
  methods: { flexDirection: 'row', gap: space[2] },
  method: {
    flex: 1,
    minHeight: touchTargetMin,
    borderRadius: radius.sm,
    borderWidth: 1.5,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodOn: { borderColor: color.blue, backgroundColor: color['blue-tint'] },
  methodText: { ...textStyle('body-strong'), color: color['blue-deep'] },
});
