import { useEffect, useState } from 'react';
import { formatDate } from '../../../../packages/i18n/src/format.mjs';
import type { QueuedItem } from '../../../../packages/mobile-core/src/offline.js';
import {
  Button,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { isPending, type FieldJob, type FieldSync } from '../sync.js';
import { Body, Row, Screen } from '../ui.js';

const KIND = {
  outcome: 'field.sync.outcome',
  visit: 'field.sync.visit',
  audit: 'field.sync.audit',
} as const satisfies Record<FieldJob['kind'], string>;

export function SavedOffline({ onBack }: { onBack: () => void }) {
  const t = useT();
  return (
    <Screen
      title={t('field.sync.savedTitle')}
      footer={
        <Button label={t('field.sync.backToday')} onPress={onBack} fullWidth />
      }
    >
      <Body>{t('field.sync.savedBody')}</Body>
    </Screen>
  );
}

export function SyncScreen({
  sync,
  onSent,
}: {
  sync: FieldSync;
  onSent: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [items, setItems] = useState<QueuedItem<FieldJob>[] | null>(null);
  const [refused, setRefused] = useState<FieldJob[]>([]);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setItems(await sync.pending());
    setRefused(await sync.refused());
  };
  useEffect(() => {
    void load();
  }, []);
  const send = async () => {
    setBusy(true);
    const { sent, remaining } = await sync.sync();
    setBusy(false);
    if (sent > 0 && remaining === 0) onSent();
    else await load();
  };
  const detail = (job: FieldJob, at: string) => {
    const waiting =
      job.kind === 'audit' ? job.photos.filter(isPending).length : 0;
    return waiting > 0
      ? t('field.sync.withPhotos', {
          time: formatDate(at, language, 'time'),
          count: waiting,
        })
      : t('field.sync.savedAt', { time: formatDate(at, language, 'time') });
  };
  return (
    <Screen
      title={t('field.sync.title')}
      footer={
        items && items.length > 0 ? (
          <Button
            label={t('field.sync.send')}
            onPress={send}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        ) : undefined
      }
    >
      <Body>{t('field.sync.body')}</Body>
      {!items ? (
        <StateView status="loading" />
      ) : items.length === 0 && refused.length === 0 ? (
        <Body muted>{t('field.sync.nothing')}</Body>
      ) : (
        <>
          {items.map((i) => (
            <Row
              key={i.id}
              title={t(KIND[i.payload.kind], { shop: i.payload.shopName })}
              detail={detail(i.payload, i.createdAt)}
            />
          ))}
          {refused.length > 0 ? (
            <Body>{t('field.sync.refused', { count: refused.length })}</Body>
          ) : null}
          {refused.map((j) => (
            <Row key={j.key} title={t(KIND[j.kind], { shop: j.shopName })} />
          ))}
        </>
      )}
    </Screen>
  );
}

export function SyncDone({
  sync,
  onBack,
}: {
  sync: FieldSync;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('field.sync.done')}
      footer={
        <Button label={t('field.sync.backToday')} onPress={onBack} fullWidth />
      }
    >
      <Body>{t('field.sync.doneBody', { count: sync.lastSent.length })}</Body>
    </Screen>
  );
}
