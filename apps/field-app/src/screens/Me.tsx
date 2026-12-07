import { useEffect, useState } from 'react';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  StateView,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Field, FieldToday } from '../field.js';
import type { Session } from '../session.js';
import { Body, Row, Screen } from '../ui.js';

const ROLE = {
  field_agent: 'field.me.agent',
  field_supervisor: 'field.me.supervisor',
  city_manager: 'field.me.cityManager',
} as const;

export function MeScreen({
  session,
  field,
  onKit,
  onSync,
  onSignOut,
}: {
  session: Session;
  field: Field;
  onKit: () => void;
  onSync: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const [today, setToday] = useState<FieldToday | null>(null);
  const [audits, setAudits] = useState<{ done: number; due: number } | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const [d, a] = await Promise.all([field.today(), field.auditCounts()]);
    setFailed(!d);
    setToday(d);
    setAudits(a);
  };
  const agent = session.role === 'field_agent';
  useEffect(() => {
    if (agent) void load();
  }, []);
  return (
    <Screen
      title={t('field.me.title')}
      footer={
        <Button
          label={t('field.me.signOut')}
          onPress={onSignOut}
          kind="quiet"
          fullWidth
        />
      }
    >
      <Card title={session.me?.name ?? ''}>
        <Body muted>{session.role ? t(ROLE[session.role]) : ''}</Body>
        {today ? <Body muted>{today.areas.join(', ')}</Body> : null}
      </Card>
      <Row title={t('field.me.sync')} onPress={onSync} />
      {!agent ? null : !today ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <>
          <Row
            title={t('field.me.onboarded')}
            note={t('field.me.ofTarget', {
              count: formatCount(today.onboardedThisMonth),
              target: formatCount(today.monthlyTarget),
            })}
          />
          {audits ? (
            <Row
              title={t('field.me.audits')}
              note={t('field.me.ofTarget', {
                count: formatCount(audits.done),
                target: formatCount(audits.due),
              })}
            />
          ) : null}
          <Row title={t('field.me.kit')} onPress={onKit} />
          <Card title={t('field.bonus.title')}>
            <Row
              title={t('field.bonus.earned')}
              detail={t('field.bonus.earnedDetail')}
              note={formatNaira(today.bonusEarnedKobo)}
            />
            <Row
              title={t('field.bonus.pending')}
              detail={t('field.bonus.pendingDetail')}
              note={formatNaira(today.bonusPendingKobo)}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}
