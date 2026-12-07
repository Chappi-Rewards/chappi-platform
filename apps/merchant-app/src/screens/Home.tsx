import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ORDER_ACCEPTANCE_MINUTES } from '../../../../packages/config/params.js';
import type { ChappiApi } from '../../../../packages/contracts/src/client.js';
import type { components } from '../../../../packages/contracts/src/schema.js';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  StateView,
  color,
  space,
  textStyle,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { Body, Screen } from '../ui.js';

type Wallet = components['schemas']['StoreWallet'];

// Greeting by the hour in Lagos, where every Chappi shop is.
export function greetingKey(now: Date) {
  const hour = Number(
    new Intl.DateTimeFormat('en-NG', {
      hour: 'numeric',
      hour12: false,
      timeZone: 'Africa/Lagos',
    }).format(now),
  );
  if (hour < 12) return 'merchant.home.morning' as const;
  return hour < 17
    ? ('merchant.home.afternoon' as const)
    : ('merchant.home.evening' as const);
}

export function Home({
  api,
  storeId,
  firstName,
  onNewSale,
  onProducts,
  notice,
  onSignOut,
  onHelp,
}: {
  api: ChappiApi;
  storeId: string;
  firstName: string;
  onNewSale: () => void;
  onProducts: () => void;
  notice?: string | null;
  onSignOut: () => void;
  onHelp: () => void;
}) {
  const t = useT();
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const [w, orders] = await Promise.all([
      api.GET('/v1/stores/{storeId}/wallet', { params: { path: { storeId } } }),
      api.GET('/v1/stores/{storeId}/orders', {
        params: { path: { storeId }, query: { status: 'placed' } },
      }),
    ]);
    if (!w.data) return setFailed(true);
    setWallet(w.data);
    setWaiting(orders.data?.items.length ?? 0);
  };
  useEffect(() => {
    void load();
  }, [storeId]);

  return (
    <Screen
      title={t(greetingKey(new Date()), { name: firstName })}
      footer={
        <>
          <Button
            label={t('merchant.home.newSale')}
            onPress={onNewSale}
            fullWidth
          />
          <Button
            label={t('merchant.home.products')}
            onPress={onProducts}
            kind="secondary"
            fullWidth
          />
        </>
      }
    >
      {notice ? (
        <Card tone="cream">
          <Body>{notice}</Body>
        </Card>
      ) : null}
      {!wallet ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <>
          <Card tone="tint" title={t('merchant.home.todaySales')}>
            <Text style={styles.big}>{formatNaira(wallet.todaySalesKobo)}</Text>
            <View style={styles.row}>
              <Stat
                label={t('merchant.home.sales')}
                value={formatCount(wallet.todayVerifiedSales)}
              />
              <Stat
                label={t('merchant.home.points')}
                value={formatCount(wallet.todayPointsGiven)}
              />
              <Stat
                label={t('merchant.home.payout')}
                value={formatNaira(wallet.dueKobo)}
              />
            </View>
          </Card>
          {waiting > 0 ? (
            <Card title={t('merchant.home.ordersWaiting', { count: waiting })}>
              <Body muted>
                {t('merchant.home.acceptWithin', {
                  minutes: ORDER_ACCEPTANCE_MINUTES,
                })}
              </Body>
            </Card>
          ) : null}
        </>
      )}
      <Button label={t('merchant.home.help')} onPress={onHelp} kind="quiet" />
      <Button
        label={t('merchant.home.signOut')}
        onPress={onSignOut}
        kind="quiet"
      />
    </Screen>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  big: { ...textStyle('display-m'), color: color.ink },
  row: { flexDirection: 'row', gap: space[3], marginTop: space[3] },
  stat: { flex: 1 },
  statLabel: { ...textStyle('small'), color: color.muted },
  statValue: { ...textStyle('body-strong'), color: color.ink },
});
