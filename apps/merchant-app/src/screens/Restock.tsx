import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  formatCount,
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  StateView,
  color,
  space,
  textStyle,
  touchTargetMin,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  allArrived,
  type Restock,
  type RestockOrder,
  type StockCredit,
  type Supplier,
  type SupplierOffer,
} from '../restock.js';
import { Body, Row, Screen, Segments } from '../ui.js';

type Lane = 'suppliers' | 'orders';

export function RestockScreen({
  restock,
  onOpen,
  onConfirm,
}: {
  restock: Restock;
  onOpen: (supplier: Supplier) => void;
  onConfirm: (order: RestockOrder) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [lane, setLane] = useState<Lane>('suppliers');
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [orders, setOrders] = useState<RestockOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const [s, o] = await Promise.all([restock.suppliers(), restock.orders()]);
    setFailed(!s || !o);
    setSuppliers(s);
    setOrders(o);
  };
  useEffect(() => {
    void load();
  }, []);
  const status = (o: RestockOrder) => {
    switch (o.status) {
      case 'placed':
        return t('merchant.restock.status.placed');
      case 'accepted':
        return t('merchant.restock.status.accepted', {
          from: formatDate(o.deliveryWindow!.from, language, 'dateTime'),
          to: formatDate(o.deliveryWindow!.to, language, 'time'),
        });
      case 'dispatched':
        return t('merchant.restock.status.dispatched', {
          from: formatDate(o.deliveryWindow!.from, language, 'dateTime'),
          to: formatDate(o.deliveryWindow!.to, language, 'time'),
        });
      case 'declined':
        return t('merchant.restock.status.declined', {
          reason: o.declineReason ?? '',
        });
      case 'delivered':
        return t('merchant.restock.status.delivered');
      case 'disputed':
        return t('merchant.restock.status.disputed', {
          amount: formatNaira(o.deliveredKobo ?? 0),
        });
    }
  };
  const list = lane === 'suppliers' ? suppliers : orders;
  return (
    <Screen title={t('merchant.restock.title')}>
      <Segments
        options={[
          { value: 'suppliers', label: t('merchant.restock.suppliers') },
          { value: 'orders', label: t('merchant.restock.orders') },
        ]}
        value={lane}
        onChange={setLane}
      />
      {!list ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : list.length === 0 ? (
        <StateView status="empty" />
      ) : lane === 'suppliers' ? (
        suppliers!.map((s) => (
          <Row
            key={s.id}
            title={s.name}
            detail={s.categories.join(', ')}
            note={t('merchant.restock.order')}
            onPress={() => onOpen(s)}
          />
        ))
      ) : (
        orders!.map((o) => (
          <Card
            key={o.id}
            title={t('merchant.restock.orderTitle', {
              supplier: o.supplierName,
              amount: formatNaira(o.totalKobo),
            })}
          >
            <Body>{status(o)}</Body>
            <Body muted>
              {t(
                o.payment === 'stock_credit'
                  ? 'merchant.restock.paidCredit'
                  : 'merchant.restock.payOnDelivery',
              )}
            </Body>
            {o.status === 'accepted' || o.status === 'dispatched' ? (
              <Button
                label={t('merchant.delivery.confirm')}
                onPress={() => onConfirm(o)}
                fullWidth
              />
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}

// A count beside a row; tapping it takes one off.
function Count({
  value,
  label,
  onPress,
}: {
  value: number;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.count}
    >
      <Text style={styles.countText}>{formatCount(value)}</Text>
    </Pressable>
  );
}

export function SupplierCatalogue({
  restock,
  onSent,
}: {
  restock: Restock;
  onSent: (order: RestockOrder) => void;
}) {
  const t = useT();
  const supplier = restock.supplier!;
  const [offers, setOffers] = useState<SupplierOffer[] | null>(null);
  const [credit, setCredit] = useState<StockCredit | null>(null);
  const [problem, setProblem] = useState<'no_credit' | 'error' | null>(null);
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);
  const changed = () => setTick((n) => n + 1);
  useEffect(() => {
    void Promise.all([restock.open(supplier), restock.stockCredit()]).then(
      ([o, c]) => {
        setOffers(o);
        setCredit(c);
      },
    );
  }, [supplier.id]);
  const send = async () => {
    setBusy(true);
    const result = await restock.place();
    setBusy(false);
    if (result === 'no_credit' || !result)
      setProblem(result ? 'no_credit' : 'error');
    else onSent(result);
  };
  const total = restock.totalKobo;
  const creditFits = credit !== null && credit.availableKobo >= total;
  if (restock.payment === 'stock_credit' && !creditFits)
    restock.payment = 'pay_on_delivery';
  return (
    <Screen
      title={supplier.name}
      footer={
        restock.lines.length > 0 ? (
          <>
            <Body>
              {t('merchant.restock.total', { amount: formatNaira(total) })}
            </Body>
            <Row
              title={t('merchant.restock.payOnDelivery')}
              selected={restock.payment === 'pay_on_delivery'}
              onPress={() => {
                restock.payment = 'pay_on_delivery';
                changed();
              }}
            />
            {credit ? (
              <Row
                title={t('merchant.restock.useCredit')}
                detail={t('merchant.restock.creditLeft', {
                  amount: formatNaira(credit.availableKobo),
                  limit: formatNaira(credit.limitKobo),
                })}
                selected={restock.payment === 'stock_credit'}
                onPress={
                  creditFits
                    ? () => {
                        restock.payment = 'stock_credit';
                        changed();
                      }
                    : undefined
                }
              />
            ) : null}
            {problem ? (
              <Body>
                {t(
                  problem === 'no_credit'
                    ? 'merchant.restock.noCredit'
                    : 'state.error',
                )}
              </Body>
            ) : null}
            <Button
              label={t('merchant.restock.send')}
              onPress={send}
              status={busy ? 'loading' : 'ready'}
              fullWidth
            />
          </>
        ) : (
          <Body muted>{t('merchant.restock.empty')}</Body>
        )
      }
    >
      {!offers ? (
        <StateView status="loading" />
      ) : offers.length === 0 ? (
        <StateView status="empty" />
      ) : (
        offers.map((o) => {
          const name = `${o.product.name} ${o.product.size}`;
          const count = restock.quantity(o.product.id);
          return (
            <View key={o.product.id} style={styles.line}>
              <View style={styles.grow}>
                <Row
                  title={name}
                  detail={t('merchant.restock.offer', {
                    price: formatNaira(o.priceKobo),
                    minimum: o.minimumQuantity,
                  })}
                  label={t('merchant.till.add', { product: name })}
                  onPress={() => {
                    restock.add(o);
                    changed();
                  }}
                />
              </View>
              {count > 0 ? (
                <Count
                  value={count}
                  label={t('merchant.till.removeOne', { product: name })}
                  onPress={() => {
                    restock.remove(o.product.id);
                    changed();
                  }}
                />
              ) : null}
            </View>
          );
        })
      )}
      <Body muted>
        {t('merchant.restock.prices', { supplier: supplier.name })}
      </Body>
    </Screen>
  );
}

export function ConfirmDelivery({
  order,
  onAllArrived,
  onIssue,
}: {
  order: RestockOrder;
  onAllArrived: () => void;
  onIssue: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('merchant.delivery.title')}
      footer={
        <>
          <Button
            label={t('merchant.delivery.all')}
            onPress={onAllArrived}
            fullWidth
          />
          <Button
            label={t('merchant.delivery.issue')}
            onPress={onIssue}
            kind="quiet"
            fullWidth
          />
        </>
      }
    >
      <Body>
        {t('merchant.delivery.order', {
          supplier: order.supplierName,
          id: order.id,
        })}
      </Body>
      {order.lines.map((l) => (
        <Row
          key={l.productId}
          title={l.name}
          detail={t('merchant.delivery.ordered', { count: l.quantity })}
          note={formatNaira(l.lineTotalKobo)}
        />
      ))}
    </Screen>
  );
}

// Counts what actually arrived, line by line, starting from everything ordered.
export function DeliveryIssue({
  order,
  onConfirm,
}: {
  order: RestockOrder;
  onConfirm: (received: Record<string, number>) => void;
}) {
  const t = useT();
  const [received, setReceived] = useState(allArrived(order));
  const change = (id: string, by: number, max: number) =>
    setReceived({
      ...received,
      [id]: Math.min(max, Math.max(0, received[id]! + by)),
    });
  const payKobo = order.lines.reduce(
    (sum, l) => sum + l.unitPriceKobo * received[l.productId]!,
    0,
  );
  return (
    <Screen
      title={t('merchant.delivery.issueTitle')}
      footer={
        <>
          <Body muted>
            {t('merchant.delivery.issueNote', { supplier: order.supplierName })}
          </Body>
          <Button
            label={t('merchant.delivery.payArrived', {
              amount: formatNaira(payKobo),
            })}
            onPress={() => onConfirm(received)}
            fullWidth
          />
        </>
      }
    >
      {order.lines.map((l) => (
        <View key={l.productId} style={styles.line}>
          <View style={styles.grow}>
            <Row
              title={l.name}
              detail={t('merchant.delivery.arrived', {
                count: received[l.productId]!,
                ordered: l.quantity,
              })}
              label={t('merchant.delivery.oneMore', { product: l.name })}
              onPress={() => change(l.productId, 1, l.quantity)}
            />
          </View>
          <Count
            value={l.quantity - received[l.productId]!}
            label={t('merchant.delivery.oneShort', { product: l.name })}
            onPress={() => change(l.productId, -1, l.quantity)}
          />
        </View>
      ))}
    </Screen>
  );
}

export function DeliveryDone({
  order,
  onBack,
}: {
  order: RestockOrder;
  onBack: () => void;
}) {
  const t = useT();
  const paid = formatNaira(order.deliveredKobo ?? 0);
  return (
    <Screen
      title={t('merchant.delivery.done')}
      footer={
        <Button
          label={t('merchant.delivery.back')}
          onPress={onBack}
          fullWidth
        />
      }
    >
      <Body>
        {t(
          order.payment === 'stock_credit'
            ? 'merchant.delivery.doneCredit'
            : 'merchant.delivery.doneCash',
          {
            supplier: order.supplierName,
            amount: paid,
          },
        )}
      </Body>
      {order.status === 'disputed' ? (
        <Body muted>
          {t('merchant.delivery.doneShort', { supplier: order.supplierName })}
        </Body>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  grow: { flex: 1 },
  count: {
    minWidth: touchTargetMin,
    minHeight: touchTargetMin,
    borderRadius: 999,
    backgroundColor: color['blue-tint'],
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { ...textStyle('body-strong'), color: color['blue-deep'] },
});
