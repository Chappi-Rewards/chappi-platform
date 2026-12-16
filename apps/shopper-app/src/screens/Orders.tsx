import { StyleSheet, Text, View } from 'react-native';
import {
  Button,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/index.mjs';
import type { Order } from '../api.js';
import { pointsFor, totalKobo, type Basket } from '../basket.js';
import { Icon } from '../icons.js';
import { Body, Display, Done, Line, Panel, Row, Screen } from '../ui.js';

type T = ReturnType<typeof useT>;

export function Cart({
  basket,
  busy,
  onPlace,
  onBack,
}: {
  basket: Basket;
  busy: boolean;
  onPlace: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const total = totalKobo(basket);
  return (
    <Screen
      title={t('shopper.basket.title')}
      onBack={onBack}
      footer={
        <Button
          label={t('shopper.basket.place', { amount: formatNaira(total) })}
          onPress={onPlace}
          status={busy ? 'loading' : basket.lines.length ? 'ready' : 'empty'}
          fullWidth
        />
      }
    >
      <Body small muted>
        {t('shopper.basket.from', { shop: basket.storeName })}
      </Body>
      <Panel>
        {basket.lines.map((line) => (
          <View key={line.productId} style={styles.line}>
            <View style={styles.lineText}>
              <Body strong small>
                {line.name}
              </Body>
              <Body small muted>
                {t('shopper.basket.each', {
                  count: line.quantity,
                  amount: formatNaira(line.priceKobo),
                })}
              </Body>
            </View>
            <Body strong small>
              {formatNaira(line.priceKobo * line.quantity)}
            </Body>
          </View>
        ))}
        <Line
          label={t('shopper.points.total')}
          value={formatNaira(total)}
          strong
        />
        <Line
          label={t('shopper.basket.earn')}
          value={t('points.count', {
            count: pointsFor(total, basket.pointsRateBps),
          })}
          last
        />
      </Panel>
      <Body small muted>
        {t('shopper.basket.pickup')}
      </Body>
    </Screen>
  );
}

export function OrderPlaced({
  order,
  onOpen,
}: {
  order: Order;
  onOpen: () => void;
}) {
  const t = useT();
  return (
    <Screen
      footer={
        <Button label={t('shopper.order.see')} onPress={onOpen} fullWidth />
      }
    >
      <Done
        title={t('shopper.order.sentTitle')}
        body={t('shopper.order.sentBody', {
          shop: order.storeName,
          time: formatDate(order.acceptBy, 'en-NG', 'time'),
        })}
      />
    </Screen>
  );
}

const STEPS: Order['status'][] = ['placed', 'accepted', 'ready', 'handed_over'];

function statusText(order: Order, t: T): string {
  switch (order.status) {
    case 'placed':
      return t('shopper.order.placed');
    case 'accepted':
      return t('shopper.order.accepted');
    case 'ready':
      return t('shopper.order.ready');
    case 'handed_over':
      return t('shopper.order.collected');
    case 'cancelled':
      return t('shopper.order.cancelled');
  }
}

export function shortId(order: Order): string {
  return order.id
    .replace(/[^0-9a-zA-Z]/g, '')
    .slice(-4)
    .toUpperCase();
}

export function OrderStatus({
  order,
  cancelling,
  onCancel,
  onBack,
}: {
  order: Order;
  cancelling: boolean;
  onCancel: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const step = STEPS.indexOf(order.status);
  const live = order.status !== 'cancelled' && order.status !== 'handed_over';
  return (
    <Screen
      title={t('shopper.order.title', { id: shortId(order) })}
      onBack={onBack}
      right={
        <View
          style={[
            styles.pill,
            {
              backgroundColor:
                order.status === 'cancelled' ? color.line : color.ugu,
            },
          ]}
        >
          <Text style={styles.pillText}>{statusText(order, t)}</Text>
        </View>
      }
      footer={
        order.status === 'placed' ? (
          <Button
            label={t('shopper.order.cancel')}
            onPress={onCancel}
            kind="danger"
            status={cancelling ? 'loading' : 'ready'}
            fullWidth
          />
        ) : null
      }
    >
      <Body small muted>
        {order.storeName}
      </Body>
      {live && order.handoverCode ? (
        <Panel style={styles.code}>
          <Body small muted>
            {t('shopper.order.code')}
          </Body>
          <Display size={44}>{order.handoverCode}</Display>
          <Body small muted center>
            {t('shopper.order.codeHint')}
          </Body>
        </Panel>
      ) : null}
      {order.status === 'cancelled' ? null : (
        <View style={styles.steps}>
          {STEPS.map((s, i) => (
            <View key={s} style={styles.step}>
              <View
                style={[
                  styles.bar,
                  { backgroundColor: i <= step ? color.blue : color.line },
                ]}
              />
              <Text style={styles.stepText}>
                {statusText({ ...order, status: s }, t)}
              </Text>
            </View>
          ))}
        </View>
      )}
      <Panel>
        {order.lines.map((line) => (
          <Line
            key={line.productId}
            label={t('shopper.order.line', {
              count: line.quantity,
              name: line.name,
            })}
            value={formatNaira(line.lineTotalKobo)}
          />
        ))}
        <Line
          label={t('shopper.points.total')}
          value={formatNaira(order.totalKobo)}
          strong
          last
        />
      </Panel>
    </Screen>
  );
}

export function OrderCancelled({
  order,
  onHome,
}: {
  order: Order;
  onHome: () => void;
}) {
  const t = useT();
  return (
    <Screen
      footer={
        <Button label={t('shopper.backHome')} onPress={onHome} fullWidth />
      }
    >
      <View style={styles.cancelled}>
        <View style={styles.cross}>
          <Icon name="close" size={40} tint={color['blue-deep']} />
        </View>
        <Display size={26}>{t('shopper.order.cancelledTitle')}</Display>
        <Body muted center>
          {t('shopper.order.cancelledBody', {
            amount: formatNaira(order.totalKobo),
          })}
        </Body>
      </View>
    </Screen>
  );
}

export function Orders({
  orders,
  loading,
  onOpen,
  onBack,
}: {
  orders: Order[];
  loading: boolean;
  onOpen: (order: Order) => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen title={t('shopper.orders.title')} onBack={onBack}>
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : orders.length === 0 ? (
        <Body muted>{t('shopper.orders.none')}</Body>
      ) : (
        orders.map((order) => (
          <Row
            key={order.id}
            icon="bag"
            title={order.storeName}
            detail={`${formatNaira(order.totalKobo)}, ${statusText(order, t)}`}
            note={t('shopper.orders.open')}
            onPress={() => onOpen(order)}
          />
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space[3],
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: color['blue-tint'],
  },
  lineText: { flex: 1 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { ...fontStyle('text', 900), fontSize: 12, color: color.ink },
  code: { alignItems: 'center' },
  steps: { flexDirection: 'row', gap: 4 },
  step: { flex: 1, gap: 6 },
  bar: { height: 6, borderRadius: 999 },
  stepText: { ...fontStyle('text', 700), fontSize: 11, color: color.ink },
  cancelled: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[3],
  },
  cross: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: color['blue-tint'],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
