import { useEffect, useState } from 'react';
import { formatCount } from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { FieldKit, FieldWork, KitItem, KitRequest } from '../fieldwork.js';
import { toUnits } from '../units.js';
import { Body, Row, Screen } from '../ui.js';

export const ITEM = {
  qrStands: 'field.kit.qrStands',
  shelfStrips: 'field.kit.shelfStrips',
  doorStickers: 'field.kit.doorStickers',
} as const satisfies Record<KitItem, string>;
const ITEMS = Object.keys(ITEM) as KitItem[];

export function KitScreen({
  work,
  onSent,
}: {
  work: FieldWork;
  onSent: (r: KitRequest) => void;
}) {
  const t = useT();
  const [kit, setKit] = useState<FieldKit | null>(null);
  const [item, setItem] = useState<KitItem | null>(null);
  const [quantity, setQuantity] = useState('');
  const [problem, setProblem] = useState<
    'invalid_quantity' | 'hub_short' | 'error' | null
  >(null);
  useEffect(() => {
    void work.kit().then(setKit);
  }, []);
  if (!kit) {
    return (
      <Screen title={t('field.kit.title')}>
        <StateView status="loading" />
      </Screen>
    );
  }
  const send = async () => {
    if (!item) return;
    const result = await work.requestKit(item, toUnits(quantity) ?? 0);
    if (!result || typeof result === 'string') setProblem(result ?? 'error');
    else onSent(result);
  };
  return (
    <Screen
      title={t('field.kit.title')}
      footer={
        <Button
          label={t('field.kit.request', { hub: kit.hubName })}
          onPress={send}
          status={item ? 'ready' : 'empty'}
          fullWidth
        />
      }
    >
      {ITEMS.map((i) => (
        <Row
          key={i}
          title={t(ITEM[i])}
          note={formatCount(kit.bag[i])}
          selected={item === i}
          onPress={() => setItem(i)}
        />
      ))}
      <Body muted>{t('field.kit.choose')}</Body>
      <Field
        label={t('field.kit.quantity')}
        value={quantity}
        onChange={setQuantity}
        keyboard="number-pad"
      />
      {problem ? (
        <Body>
          {t(
            problem === 'invalid_quantity'
              ? 'field.kit.invalid'
              : problem === 'hub_short'
                ? 'field.kit.hubShort'
                : 'state.error',
          )}
        </Body>
      ) : null}
    </Screen>
  );
}

export function KitRequested({
  request,
  onBack,
}: {
  request: KitRequest;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('field.kit.sent')}
      footer={<Button label={t('action.back')} onPress={onBack} fullWidth />}
    >
      <Body>
        {t('field.kit.sentBody', {
          count: formatCount(request.quantity),
          item: t(ITEM[request.item]),
          hub: request.hubName,
        })}
      </Body>
    </Screen>
  );
}
