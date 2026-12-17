'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  formatBps,
  formatCount,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  Table,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import {
  CITIES,
  lagosDay,
  type ChecklistItemId,
  type City,
  type CityChecklist,
  type CityLaunch,
  type FieldAgent,
  type FieldHub,
  type FieldSummary,
} from './fieldops.js';
import { page } from './styles.js';

const CITY = {
  abuja: 'ops.city.abuja',
  kaduna: 'ops.city.kaduna',
  kano: 'ops.city.kano',
} as const satisfies Record<City, string>;
const KIT = {
  qrStands: 'ops.field.qrStands',
  shelfStrips: 'ops.field.shelfStrips',
  doorStickers: 'ops.field.doorStickers',
} as const;
const ITEM = {
  city_manager_hired: 'ops.checklist.manager',
  hub_signed: 'ops.checklist.hub',
  distributors_signed: 'ops.checklist.distributors',
  field_team_trained: 'ops.checklist.training',
  kit_printed: 'ops.checklist.kit',
  language_packs_checked: 'ops.checklist.language',
  launch_campaign_lined_up: 'ops.checklist.campaign',
  support_hours_cover_city: 'ops.checklist.support',
  intercity_security_protocol: 'ops.checklist.security',
  launch_budget_released: 'ops.checklist.budget',
} as const satisfies Record<ChecklistItemId, string>;
const RIDE_ALONG_DAYS = [1, 2, 3, 4, 5];

function CityTabs({
  city,
  onChange,
}: {
  city: City;
  onChange: (c: City) => void;
}) {
  const t = useT();
  return (
    <div style={page.row}>
      {CITIES.map((c) => (
        <button
          key={c}
          type="button"
          onClick={() => onChange(c)}
          style={{
            ...page.navLink,
            ...(c === city ? page.navOn : {}),
            border: 0,
            cursor: 'pointer',
          }}
        >
          {t(CITY[c])}
        </button>
      ))}
    </div>
  );
}

export function FieldMonth() {
  const t = useT();
  const router = useRouter();
  const { field } = useConsole();
  const [city, setCity] = useState<City>('abuja');
  const [data, setData] = useState<{
    summary: FieldSummary;
    hubs: FieldHub[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    setData(null);
    const found = await field.month(city);
    setFailed(!found);
    setData(found);
  };
  useEffect(() => {
    void load();
  }, [city]);
  const s = data?.summary;
  return (
    <>
      <h1 style={page.title}>{t('ops.field.title')}</h1>
      <CityTabs city={city} onChange={setCity} />
      {!data || !s ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <>
          <Card title={t('ops.field.month', { month: s.month })}>
            <p style={page.body}>
              {t('ops.field.visited', { count: formatCount(s.shopsVisited) })}
            </p>
            <p style={page.body}>
              {t('ops.field.onboarded', { count: formatCount(s.onboarded) })}
            </p>
            <p style={page.body}>
              {t('ops.field.activated', {
                count: formatCount(s.activated),
                share: formatBps(s.activatedBps),
              })}
            </p>
            <p style={page.body}>
              {t('ops.field.audits', {
                done: formatCount(s.auditsDone),
                due: formatCount(s.auditsDue),
              })}
            </p>
          </Card>
          <Card title={t('ops.field.agents')}>
            <Table
              rows={s.agents}
              status={s.agents.length === 0 ? 'empty' : 'ready'}
              rowKey={(row) => row.id}
              onRowPress={(row) => router.push(`/field/view/?id=${row.id}`)}
              columns={[
                {
                  key: 'name',
                  header: t('ops.field.agent'),
                  render: (row) => row.name,
                },
                {
                  key: 'areas',
                  header: t('ops.merchants.area'),
                  render: (row) => row.areas.join(', '),
                },
                {
                  key: 'onboarded',
                  header: t('ops.field.onboardedCol'),
                  align: 'end',
                  render: (row) => formatCount(row.onboarded),
                },
                {
                  key: 'active',
                  header: t('ops.field.activeCol'),
                  align: 'end',
                  render: (row) => formatBps(row.activatedBps),
                },
                {
                  key: 'audits',
                  header: t('ops.field.auditsCol'),
                  align: 'end',
                  render: (row) =>
                    `${formatCount(row.auditsDone)}/${formatCount(row.auditsDue)}`,
                },
              ]}
            />
          </Card>
          <Card title={t('ops.field.hubs')}>
            {data.hubs.length === 0 ? (
              <p style={page.muted}>{t('ops.field.noHubs')}</p>
            ) : null}
            {data.hubs.map((h) => (
              <div key={h.id} style={page.message}>
                <div style={page.row}>
                  <p style={page.body}>{h.name}</p>
                  {h.low.length > 0 ? (
                    <Pill label={t('ops.field.low')} tone="jollof" />
                  ) : (
                    <Pill label={t('ops.field.ok')} tone="ugu" />
                  )}
                </div>
                <p style={page.muted}>
                  {(Object.keys(KIT) as (keyof typeof KIT)[])
                    .map((k) =>
                      t('ops.field.stock', {
                        item: t(KIT[k]),
                        count: formatCount(h.stock[k]),
                        level: formatCount(h.reorderLevel[k]),
                      }),
                    )
                    .join(', ')}
                </p>
              </div>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

export function AgentView({ agentId }: { agentId: string }) {
  const t = useT();
  const language = useLanguage();
  const { field, session } = useConsole();
  const [agent, setAgent] = useState<FieldAgent | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void field.agent(agentId).then((a) => {
      setFailed(!a);
      setAgent(a);
    });
  }, [agentId]);
  if (!agent) return <StateView status={failed ? 'error' : 'loading'} />;
  const book = async (on: string) => {
    const booked = await field.rideAlong(agent.id, on);
    if (booked) setAgent(booked);
    else setFailed(true);
  };
  const now = new Date();
  return (
    <>
      <h1 style={page.title}>{agent.name}</h1>
      <p style={page.muted}>
        {t('ops.field.agentLine', {
          city: t(CITY[agent.city]),
          areas: agent.areas.join(', '),
          supervisor: agent.supervisorName,
        })}
      </p>
      <div style={page.columns}>
        <Card title={t('ops.field.thisMonth')}>
          <p style={page.body}>
            {t('ops.field.onboardedOf', {
              count: formatCount(agent.onboarded),
              target: formatCount(agent.monthlyTarget),
            })}
          </p>
          <p style={page.body}>
            {t('ops.field.activated', {
              count: formatCount(agent.activated),
              share: formatBps(agent.activatedBps),
            })}
          </p>
          <p style={page.body}>
            {t('ops.field.audits', {
              done: formatCount(agent.auditsDone),
              due: formatCount(agent.auditsDue),
            })}
          </p>
          <p style={page.body}>
            {t('ops.field.visitsToday', {
              count: formatCount(agent.visitsToday),
            })}
          </p>
          <p style={page.body}>
            {t('ops.field.bonus', {
              amount: formatNaira(agent.bonusEarnedKobo),
            })}
          </p>
        </Card>
        <Card title={t('ops.field.rideAlong')}>
          {agent.rideAlong ? (
            <p style={page.body}>
              {t('ops.field.booked', {
                date: formatDate(agent.rideAlong.on, language),
                name: agent.rideAlong.supervisorName,
              })}
            </p>
          ) : (
            <p style={page.muted}>{t('ops.field.noRideAlong')}</p>
          )}
          {session.can('assign_ride_alongs')
            ? RIDE_ALONG_DAYS.map((ahead) => {
                const on = lagosDay(now, ahead);
                return (
                  <Button
                    key={on}
                    kind="quiet"
                    label={t('ops.field.bookOn', {
                      date: formatDate(on, language),
                    })}
                    onPress={() => book(on)}
                  />
                );
              })
            : null}
        </Card>
      </div>
    </>
  );
}

export function Cities() {
  const t = useT();
  const router = useRouter();
  const { field } = useConsole();
  const [cities, setCities] = useState<CityLaunch[] | null>(null);
  useEffect(() => {
    void field.cities().then(setCities);
  }, []);
  return (
    <>
      <h1 style={page.title}>{t('ops.cities.title')}</h1>
      <Card>
        <Table
          status={!cities ? 'loading' : cities.length === 0 ? 'empty' : 'ready'}
          rows={cities ?? []}
          rowKey={(row) => row.city}
          onRowPress={(row) => router.push(`/cities/view/?id=${row.city}`)}
          columns={[
            {
              key: 'city',
              header: t('ops.cities.city'),
              render: (row) => t(CITY[row.city]),
            },
            {
              key: 'status',
              header: t('ops.merchants.status'),
              render: (row) => (
                <Pill
                  label={t(
                    row.status === 'live'
                      ? 'ops.cities.live'
                      : 'ops.cities.preparing',
                  )}
                  tone={row.status === 'live' ? 'ugu' : 'yellow'}
                />
              ),
            },
            {
              key: 'month',
              header: t('ops.cities.launch'),
              render: (row) => row.launchMonth,
            },
            {
              key: 'distributors',
              header: t('ops.cities.distributors'),
              align: 'end',
              render: (row) =>
                `${row.distributorsSigned}/${row.distributorsRequired}`,
            },
            {
              key: 'team',
              header: t('ops.cities.team'),
              render: (row) =>
                t(
                  row.teamStatus === 'hired'
                    ? 'ops.cities.hired'
                    : 'ops.cities.recruiting',
                ),
            },
            {
              key: 'checklist',
              header: t('ops.cities.checklist'),
              align: 'end',
              render: (row) => `${row.checklistDone}/${row.checklistTotal}`,
            },
          ]}
        />
      </Card>
    </>
  );
}

export function Checklist({ city }: { city: City }) {
  const t = useT();
  const language = useLanguage();
  const { field, session } = useConsole();
  const [list, setList] = useState<CityChecklist | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void field.checklist(city).then(setList);
  }, [city]);
  if (!list) return <StateView status="loading" />;
  const can = session.can('complete_launch_checklist');
  const done = async (id: ChecklistItemId) => {
    const result = await field.complete(city, id, notes[id] ?? '');
    if (result === 'too_short') return setProblem(t('ops.ticket.tooShort'));
    if (result === 'not_ready') return setProblem(t('ops.checklist.notReady'));
    if (!result) return setProblem(t('state.error'));
    setProblem(null);
    setList(result);
  };
  return (
    <>
      <h1 style={page.title}>
        {t('ops.checklist.title', { city: t(CITY[city]) })}
      </h1>
      {problem ? <p style={page.body}>{problem}</p> : null}
      <Card>
        {list.items.map((item) => (
          <div key={item.id} style={page.message}>
            <div style={page.row}>
              <p style={page.body}>{t(ITEM[item.id])}</p>
              <Pill
                label={t(
                  item.done ? 'ops.checklist.done' : 'ops.checklist.open',
                )}
                tone={item.done ? 'ugu' : 'white'}
              />
            </div>
            {item.done ? (
              <p style={page.muted}>
                {t('ops.checklist.doneBy', {
                  by: item.doneBy ?? '',
                  at: item.doneAt ? formatDate(item.doneAt, language) : '',
                  note: item.note ?? '',
                })}
              </p>
            ) : can ? (
              <>
                <Field
                  label={t('ops.checklist.how')}
                  value={notes[item.id] ?? ''}
                  onChange={(v) => setNotes({ ...notes, [item.id]: v })}
                />
                <Button
                  label={t('ops.checklist.markDone')}
                  kind="secondary"
                  onPress={() => done(item.id)}
                />
              </>
            ) : null}
          </div>
        ))}
      </Card>
    </>
  );
}
