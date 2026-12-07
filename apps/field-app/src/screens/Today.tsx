import { useEffect, useState } from 'react';
import {
  formatCount,
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type {
  Field,
  FieldToday,
  NotInterestedReason,
  PlanItem,
  Prospect,
} from '../field.js';
import { Body, Row, Screen } from '../ui.js';

const KIND = {
  new_shop: 'field.today.newShop',
  follow_up: 'field.today.followUp',
  audit: 'field.today.audit',
} as const satisfies Record<PlanItem['kind'], string>;
const ACTION = {
  new_shop: 'field.today.visit',
  follow_up: 'field.today.visit',
  audit: 'field.today.auditAction',
} as const satisfies Record<PlanItem['kind'], string>;

export function TodayScreen({
  field,
  firstName,
  onOpen,
}: {
  field: Field;
  firstName: string;
  onOpen: (item: PlanItem) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [today, setToday] = useState<FieldToday | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await field.today();
    setFailed(!found);
    setToday(found);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!today) {
    return (
      <Screen title={t('field.today.title', { name: firstName })}>
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      </Screen>
    );
  }
  return (
    <Screen title={t('field.today.title', { name: firstName })}>
      <Body muted>{today.areas.join(', ')}</Body>
      <Card tone="tint">
        <Row
          title={t('field.today.onboardedToday')}
          note={formatCount(today.onboardedToday)}
        />
        <Row
          title={t('field.today.month')}
          detail={t('field.today.target', {
            target: formatCount(today.monthlyTarget),
          })}
          note={formatCount(today.onboardedThisMonth)}
        />
        <Row
          title={t('field.today.bonus')}
          note={formatNaira(today.bonusEarnedKobo)}
        />
      </Card>
      {today.plan.length === 0 ? (
        <StateView status="empty" />
      ) : (
        today.plan.map((item) => (
          <Row
            key={`${item.kind}-${item.id}`}
            title={item.name}
            detail={
              item.plannedAt
                ? t('field.today.planned', {
                    kind: t(KIND[item.kind]),
                    detail: item.detail,
                    time: formatDate(item.plannedAt, language, 'time'),
                  })
                : t('field.today.unplanned', {
                    kind: t(KIND[item.kind]),
                    detail: item.detail,
                  })
            }
            note={t(ACTION[item.kind])}
            onPress={() => onOpen(item)}
          />
        ))
      )}
    </Screen>
  );
}

const SOURCE = {
  field: 'field.visit.sourceField',
  rep_referral: 'field.visit.sourceRep',
  walk_in: 'field.visit.sourceWalkIn',
} as const satisfies Record<Prospect['source'], string>;

// A shop on the plan: start onboarding, or record that the owner was out or not interested.
export function Visit({
  field,
  prospectId,
  onOnboard,
  onNotInterested,
  onDone,
  onOffline,
}: {
  field: Field;
  prospectId: string;
  onOnboard?: (prospect: Prospect) => void;
  onNotInterested: (prospect: Prospect) => void;
  onDone: () => void;
  onOffline: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [prospect, setProspect] = useState<Prospect | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void field.prospect(prospectId).then((p) => {
      setFailed(!p);
      setProspect(p);
    });
  }, [prospectId]);
  if (!prospect) {
    return (
      <Screen>
        <StateView status={failed ? 'error' : 'loading'} />
      </Screen>
    );
  }
  const p = prospect;
  const notIn = async () => {
    const result = await field.ownerNotIn(p);
    if (result === 'saved_offline') onOffline();
    else if (result) onDone();
    else setFailed(true);
  };
  return (
    <Screen
      title={p.shopName}
      footer={
        <>
          {onOnboard ? (
            <Button
              label={t('field.visit.onboard')}
              onPress={() => onOnboard(p)}
              fullWidth
            />
          ) : null}
          <Button
            label={t('field.visit.notIn')}
            onPress={notIn}
            kind="secondary"
            fullWidth
          />
          <Button
            label={t('field.visit.notInterested')}
            onPress={() => onNotInterested(p)}
            kind="quiet"
            fullWidth
          />
        </>
      }
    >
      <Body>
        {p.plannedAt
          ? t('field.visit.where', {
              area: p.area,
              landmark: p.landmark,
              time: formatDate(p.plannedAt, language, 'time'),
            })
          : t('field.visit.whereOnly', { area: p.area, landmark: p.landmark })}
      </Body>
      <Row title={t('field.visit.owner')} detail={p.ownerName} />
      <Row
        title={t('field.visit.phone')}
        detail={t('field.visit.phoneLast4', { last4: p.phoneLast4 })}
      />
      <Row
        title={t('field.visit.source')}
        detail={
          p.referredBy
            ? t('field.visit.referredBy', {
                source: t(SOURCE[p.source]),
                by: p.referredBy,
              })
            : t(SOURCE[p.source])
        }
      />
      {failed ? <Body>{t('state.error')}</Body> : null}
    </Screen>
  );
}

const REASONS: {
  value: NotInterestedReason;
  key:
    | 'field.why.fees'
    | 'field.why.noSmartphone'
    | 'field.why.thinking'
    | 'field.why.other';
}[] = [
  { value: 'fees', key: 'field.why.fees' },
  { value: 'no_smartphone', key: 'field.why.noSmartphone' },
  { value: 'thinking', key: 'field.why.thinking' },
  { value: 'other', key: 'field.why.other' },
];

export function NotInterested({
  field,
  prospect,
  onDone,
  onOffline,
}: {
  field: Field;
  prospect: Prospect;
  onDone: () => void;
  onOffline: () => void;
}) {
  const t = useT();
  const [reason, setReason] = useState<NotInterestedReason | null>(null);
  const [failed, setFailed] = useState(false);
  const save = async () => {
    if (!reason) return;
    const result = await field.notInterested(prospect, reason);
    if (result === 'saved_offline') onOffline();
    else if (result) onDone();
    else setFailed(true);
  };
  return (
    <Screen
      title={t('field.why.title')}
      footer={
        <Button
          label={t('field.why.save')}
          onPress={save}
          status={!reason ? 'empty' : failed ? 'error' : 'ready'}
          fullWidth
        />
      }
    >
      <Body muted>{prospect.shopName}</Body>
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
