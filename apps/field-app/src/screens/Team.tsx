import { useEffect, useState } from 'react';
import {
  formatBps,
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
import {
  lagosDay,
  type FieldAgent,
  type FieldHub,
  type FieldSummary,
  type FieldTeam,
  type Team,
} from '../team.js';
import { Body, Row, Screen } from '../ui.js';
import { ITEM } from './Kit.js';

const RIDE_ALONG_DAYS = [1, 2, 3, 4, 5];

export function TeamScreen({
  team,
  onOpen,
}: {
  team: Team;
  onOpen: (agentId: string) => void;
}) {
  const t = useT();
  const [data, setData] = useState<FieldTeam | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await team.team();
    setFailed(!found);
    setData(found);
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <Screen title={t('field.team.title')}>
      {!data ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <>
          <Body muted>
            {t('field.team.body', {
              count: data.agents.length,
              areas: data.areas.join(', '),
            })}
          </Body>
          {data.agents.map((a) => (
            <Row
              key={a.id}
              title={a.name}
              detail={t('field.team.line', {
                onboarded: formatCount(a.onboarded),
                active: formatBps(a.activatedBps),
              })}
              note={t('field.alerts.view')}
              onPress={() => onOpen(a.id)}
            />
          ))}
        </>
      )}
    </Screen>
  );
}

export function AgentScreen({
  team,
  agentId,
  onBooked,
}: {
  team: Team;
  agentId: string;
  onBooked: (agent: FieldAgent) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [agent, setAgent] = useState<FieldAgent | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void team.agent(agentId).then(setAgent);
  }, [agentId]);
  if (!agent) {
    return (
      <Screen>
        <StateView status="loading" />
      </Screen>
    );
  }
  const book = async () => {
    if (!day) return;
    const booked = await team.rideAlong(agent.id, day);
    if (booked) onBooked(booked);
    else setFailed(true);
  };
  const now = new Date();
  return (
    <Screen
      title={agent.name}
      footer={
        <Button
          label={t('field.agent.book')}
          onPress={book}
          status={!day ? 'empty' : failed ? 'error' : 'ready'}
          fullWidth
        />
      }
    >
      <Row
        title={t('field.me.onboarded')}
        note={t('field.me.ofTarget', {
          count: formatCount(agent.onboarded),
          target: formatCount(agent.monthlyTarget),
        })}
      />
      <Row
        title={t('field.agent.activated')}
        note={formatBps(agent.activatedBps)}
      />
      <Row
        title={t('field.me.audits')}
        note={t('field.me.ofTarget', {
          count: formatCount(agent.auditsDone),
          target: formatCount(agent.auditsDue),
        })}
      />
      <Row
        title={t('field.agent.visitsToday')}
        note={formatCount(agent.visitsToday)}
      />
      <Row
        title={t('field.bonus.earned')}
        note={formatNaira(agent.bonusEarnedKobo)}
      />
      {agent.rideAlong ? (
        <Body>
          {t('field.agent.booked', {
            date: formatDate(agent.rideAlong.on, language),
            name: agent.rideAlong.supervisorName,
          })}
        </Body>
      ) : null}
      <Body>{t('field.agent.rideAlong')}</Body>
      {RIDE_ALONG_DAYS.map((ahead) => {
        const on = lagosDay(now, ahead);
        return (
          <Row
            key={on}
            title={formatDate(on, language)}
            selected={day === on}
            onPress={() => setDay(on)}
          />
        );
      })}
    </Screen>
  );
}

export function RideAlongBooked({
  agent,
  onBack,
}: {
  agent: FieldAgent;
  onBack: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  return (
    <Screen
      title={t('field.agent.bookedTitle')}
      footer={
        <Button label={t('field.agent.back')} onPress={onBack} fullWidth />
      }
    >
      <Body>
        {t('field.agent.bookedBody', {
          name: agent.name,
          date: agent.rideAlong ? formatDate(agent.rideAlong.on, language) : '',
        })}
      </Body>
    </Screen>
  );
}

export function CityScreen({ team }: { team: Team }) {
  const t = useT();
  const [data, setData] = useState<{
    summary: FieldSummary;
    hubs: FieldHub[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await team.city();
    setFailed(!found);
    setData(found);
  };
  useEffect(() => {
    void load();
  }, []);
  if (!data) {
    return (
      <Screen title={t('field.city.title')}>
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      </Screen>
    );
  }
  const s = data.summary;
  return (
    <Screen title={s.city}>
      <Body muted>{t('field.city.body')}</Body>
      <Card tone="tint">
        <Row
          title={t('field.city.visited')}
          note={formatCount(s.shopsVisited)}
        />
        <Row
          title={t('field.city.onboarded')}
          note={formatCount(s.onboarded)}
        />
        <Row
          title={t('field.city.activated')}
          note={t('field.city.activatedValue', {
            count: formatCount(s.activated),
            share: formatBps(s.activatedBps),
          })}
        />
        <Row
          title={t('field.me.audits')}
          note={t('field.me.ofTarget', {
            count: formatCount(s.auditsDone),
            target: formatCount(s.auditsDue),
          })}
        />
      </Card>
      {data.hubs.map((h) => (
        <Row
          key={h.id}
          title={h.name}
          detail={
            h.low.length === 0
              ? t('field.city.stockOk')
              : t('field.city.low', {
                  items: h.low.map((i) => t(ITEM[i])).join(', '),
                })
          }
        />
      ))}
      {s.agents.map((a) => (
        <Row
          key={a.id}
          title={a.name}
          detail={t('field.team.line', {
            onboarded: formatCount(a.onboarded),
            active: formatBps(a.activatedBps),
          })}
        />
      ))}
    </Screen>
  );
}
