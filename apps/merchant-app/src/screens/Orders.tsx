import { useEffect, useState } from 'react';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  timeLeft,
  type DeclineReason,
  type Order,
  type Orders,
} from '../orders.js';
import { Body, Row, Screen, Segments } from '../ui.js';

type Lane = 'placed' | 'accepted' | 'ready';
export type OrderMove = 'decline' | 'itemOut' | 'handover';
const LANES: {
  value: Lane;
  key:
    | 'merchant.orders.new'
    | 'merchant.orders.preparing'
    | 'merchant.orders.ready';
}[] = [
  { value: 'placed', key: 'merchant.orders.new' },
  { value: 'accepted', key: 'merchant.orders.preparing' },
  { value: 'ready', key: 'merchant.orders.ready' },
];
const TICK_MS = 1000;

export function OrdersScreen({
  orders,
  onMove,
}: {
  orders: Orders;
  onMove: (order: Order, move: OrderMove) => void;
}) {
  const t = useT();
  const [lane, setLane] = useState<Lane>('placed');
  const [lists, setLists] = useState<Record<Lane, Order[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = async () => {
    setFailed(false);
    const [placed, accepted, ready] = await Promise.all(
      LANES.map((l) => orders.list(l.value)),
    );
    if (!placed || !accepted || !ready) return setFailed(true);
    setLists({ placed, accepted, ready });
  };
  useEffect(() => {
    void load();
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const act = async (step: Promise<Order | null>) => {
    if (await step) await load();
    else setFailed(true);
  };

  return (
    <Screen title={t('merchant.orders.title')}>
      <Segments
        options={LANES.map((l) => ({
          value: l.value,
          label: t(l.key, { count: lists?.[l.value].length ?? 0 }),
        }))}
        value={lane}
        onChange={setLane}
      />
      {!lists ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : lists[lane].length === 0 ? (
        <StateView status="empty" />
      ) : (
        lists[lane].map((order) => (
          <Card
            key={order.id}
            title={t('merchant.orders.order', { id: order.id })}
          >
            {lane === 'placed' ? (
              <Body>
                {t('merchant.orders.left', {
                  time: timeLeft(order.acceptBy, now),
                })}
              </Body>
            ) : null}
            {order.lines.map((line) => (
              <Body key={line.productId} muted>
                {t('merchant.orders.line', {
                  name: line.name,
                  quantity: line.quantity,
                })}
              </Body>
            ))}
            <Body>
              {t('merchant.orders.items', {
                count: order.lines.reduce((sum, l) => sum + l.quantity, 0),
                amount: formatNaira(order.totalKobo),
              })}
            </Body>
            <Body muted>
              {t('merchant.orders.commission', {
                amount: formatNaira(order.commissionKobo),
              })}
            </Body>
            {lane === 'placed' ? (
              <>
                <Button
                  label={t('merchant.orders.accept')}
                  onPress={() => act(orders.accept(order.id))}
                  fullWidth
                />
                <Button
                  label={t('merchant.orders.decline')}
                  onPress={() => onMove(order, 'decline')}
                  kind="quiet"
                  fullWidth
                />
              </>
            ) : lane === 'accepted' ? (
              <>
                <Button
                  label={t('merchant.orders.packed')}
                  onPress={() => act(orders.ready(order.id))}
                  fullWidth
                />
                <Button
                  label={t('merchant.orders.itemOut')}
                  onPress={() => onMove(order, 'itemOut')}
                  kind="quiet"
                  fullWidth
                />
              </>
            ) : (
              <Button
                label={t('merchant.orders.handOver')}
                onPress={() => onMove(order, 'handover')}
                fullWidth
              />
            )}
          </Card>
        ))
      )}
    </Screen>
  );
}

const REASONS: {
  value: DeclineReason;
  key:
    | 'merchant.decline.outOfStock'
    | 'merchant.decline.shopClosed'
    | 'merchant.decline.busy';
}[] = [
  { value: 'out_of_stock', key: 'merchant.decline.outOfStock' },
  { value: 'shop_closed', key: 'merchant.decline.shopClosed' },
  { value: 'other', key: 'merchant.decline.busy' },
];

export function DeclineOrder({
  orders,
  order,
  onDone,
}: {
  orders: Orders;
  order: Order;
  onDone: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState<DeclineReason>('out_of_stock');
  const [failed, setFailed] = useState(false);
  const decline = async () =>
    (await orders.decline(order.id, reason)) ? onDone() : setFailed(true);
  return (
    <Screen
      title={t('merchant.decline.title', { id: order.id })}
      footer={
        <Button
          label={t('merchant.decline.confirm')}
          onPress={decline}
          kind="danger"
          status={failed ? 'error' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.decline.body')}</Body>
      {REASONS.map((r) => (
        <Row
          key={r.value}
          title={t(r.key)}
          selected={reason === r.value}
          onPress={() => setReason(r.value)}
        />
      ))}
    </Screen>
  );
}

export function ItemOut({
  orders,
  order,
  onDone,
}: {
  orders: Orders;
  order: Order;
  onDone: () => void;
}) {
  const t = useT();
  const [out, setOut] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const toggle = (id: string) =>
    setOut(out.includes(id) ? out.filter((x) => x !== id) : [...out, id]);
  const refund = order.lines
    .filter((l) => out.includes(l.productId))
    .reduce((sum, l) => sum + l.lineTotalKobo, 0);
  const confirm = async () =>
    (await orders.ready(order.id, out)) ? onDone() : setFailed(true);
  return (
    <Screen
      title={t('merchant.itemOut.title')}
      footer={
        <Button
          label={t('merchant.itemOut.confirm', { amount: formatNaira(refund) })}
          onPress={confirm}
          status={out.length === 0 ? 'empty' : failed ? 'error' : 'ready'}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.itemOut.body')}</Body>
      {order.lines.map((l) => (
        <Row
          key={l.productId}
          title={t('merchant.orders.line', {
            name: l.name,
            quantity: l.quantity,
          })}
          note={formatNaira(l.lineTotalKobo)}
          selected={out.includes(l.productId)}
          onPress={() => toggle(l.productId)}
        />
      ))}
    </Screen>
  );
}

export function HandOver({
  orders,
  order,
  onDone,
}: {
  orders: Orders;
  order: Order;
  onDone: (order: Order) => void;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<'wrong_code' | 'error' | null>(null);
  const confirm = async () => {
    const result = await orders.handOver(order.id, code);
    if (result === 'wrong_code') setProblem('wrong_code');
    else if (!result) setProblem('error');
    else onDone(result);
  };
  return (
    <Screen
      title={t('merchant.handover.title', { id: order.id })}
      footer={
        <Button
          label={t('merchant.handover.confirm')}
          onPress={confirm}
          fullWidth
        />
      }
    >
      <Body>{t('merchant.handover.body')}</Body>
      <Field
        label={t('merchant.handover.code')}
        value={code}
        onChange={setCode}
        keyboard="number-pad"
        error={
          problem === 'wrong_code'
            ? t('merchant.handover.wrong')
            : problem
              ? t('state.error')
              : undefined
        }
      />
    </Screen>
  );
}

export function HandedOver({
  order,
  onBack,
}: {
  order: Order;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('merchant.handover.done')}
      footer={
        <Button
          label={t('merchant.handover.back')}
          onPress={onBack}
          fullWidth
        />
      }
    >
      <Body>
        {t('merchant.handover.doneBody', {
          amount: formatNaira(order.totalKobo - order.commissionKobo),
          points: formatCount(order.pointsEarned),
        })}
      </Body>
    </Screen>
  );
}
