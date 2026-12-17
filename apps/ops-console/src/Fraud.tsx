'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatDate, formatNaira } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  Table,
  useLanguage,
  useT,
  type PillTone,
  type Status,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import type {
  FraudAction,
  FraudCase,
  FraudCaseStatus,
  FraudProblem,
} from './fraud.js';
import { page } from './styles.js';

const STATUS: Record<
  FraudCaseStatus,
  {
    key:
      | 'ops.fraud.open'
      | 'ops.fraud.holding'
      | 'ops.fraud.cleared'
      | 'ops.fraud.clawedBack'
      | 'ops.fraud.suspended';
    tone: PillTone;
  }
> = {
  open: { key: 'ops.fraud.open', tone: 'yellow' },
  holding: { key: 'ops.fraud.holding', tone: 'jollof' },
  cleared: { key: 'ops.fraud.cleared', tone: 'ugu' },
  clawed_back: { key: 'ops.fraud.clawedBack', tone: 'white' },
  suspended: { key: 'ops.fraud.suspended', tone: 'white' },
};
const RULE = {
  product_weekly_sales_above_baseline: 'ops.fraud.ruleBaseline',
  phone_rewarded_at_too_many_stores: 'ops.fraud.rulePhone',
  shopper_unit_limit: 'ops.fraud.ruleUnits',
  units_above_recorded_stock: 'ops.fraud.ruleStock',
  anomaly_score: 'ops.fraud.ruleAnomaly',
  field_audit: 'ops.fraud.ruleAudit',
} as const satisfies Record<FraudCase['flags'][number]['rule'], string>;
const ACTION = {
  hold: 'ops.fraud.actionHold',
  release_hold: 'ops.fraud.actionRelease',
  clawback: 'ops.fraud.actionClawback',
  suspend: 'ops.fraud.actionSuspend',
} as const;
const OUTCOME = {
  done: 'ops.fraud.done',
  pending: 'ops.fraud.pending',
  rejected: 'ops.fraud.rejected',
} as const;
const PROBLEM = {
  too_short: 'ops.ticket.tooShort',
  invalid_amount: 'ops.fraud.invalidAmount',
  same_person: 'ops.fraud.samePerson',
  error: 'state.error',
} as const satisfies Record<FraudProblem, string>;

export function FraudCases() {
  const t = useT();
  const language = useLanguage();
  const router = useRouter();
  const { fraud } = useConsole();
  const [status, setStatus] = useState<FraudCaseStatus | 'all'>('open');
  const [cases, setCases] = useState<FraudCase[]>([]);
  const [state, setState] = useState<Status>('loading');
  const load = async () => {
    setState('loading');
    const found = await fraud.cases(status === 'all' ? undefined : status);
    if (!found) return setState('error');
    setCases(found);
    setState(found.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, [status]);
  return (
    <>
      <h1 style={page.title}>{t('ops.fraud.title')}</h1>
      <div style={page.row}>
        {(['open', 'holding', 'cleared', 'clawed_back', 'all'] as const).map(
          (s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatus(s)}
              style={{
                ...page.navLink,
                ...(s === status ? page.navOn : {}),
                border: 0,
                cursor: 'pointer',
              }}
            >
              {s === 'all' ? t('ops.fraud.all') : t(STATUS[s].key)}
            </button>
          ),
        )}
      </div>
      <Card>
        <Table
          status={state}
          onRetry={load}
          rows={cases}
          rowKey={(row) => row.id}
          onRowPress={(row) => router.push(`/fraud/view/?id=${row.id}`)}
          columns={[
            {
              key: 'shop',
              header: t('ops.merchants.shop'),
              render: (row) => row.storeName,
            },
            {
              key: 'flags',
              header: t('ops.fraud.flags'),
              render: (row) => row.flags.map((f) => t(RULE[f.rule])).join(', '),
            },
            {
              key: 'status',
              header: t('ops.merchants.status'),
              render: (row) => (
                <Pill
                  label={t(STATUS[row.status].key)}
                  tone={STATUS[row.status].tone}
                />
              ),
            },
            {
              key: 'held',
              header: t('ops.fraud.held'),
              align: 'end',
              render: (row) => formatNaira(row.heldKobo),
            },
            {
              key: 'opened',
              header: t('ops.fraud.opened'),
              render: (row) => formatDate(row.openedAt, language),
            },
          ]}
        />
      </Card>
    </>
  );
}

export function FraudCaseView({ caseId }: { caseId: string }) {
  const t = useT();
  const language = useLanguage();
  const { fraud, session } = useConsole();
  const [fraudCase, setCase] = useState<FraudCase | null>(null);
  const [failed, setFailed] = useState(false);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [action, setAction] = useState<FraudAction>('release_hold');
  const [problem, setProblem] = useState<FraudProblem | null>(null);
  useEffect(() => {
    void fraud.case(caseId).then((c) => {
      setFailed(!c);
      setCase(c);
    });
  }, [caseId]);
  if (!fraudCase) return <StateView status={failed ? 'error' : 'loading'} />;
  const c = fraudCase;
  const myId = session.me?.id ?? '';
  const act = async (step: Promise<FraudCase | FraudProblem>) => {
    const result = await step;
    if (typeof result === 'string') return setProblem(result);
    setProblem(null);
    setCase(result);
    setAmount('');
    setNote('');
  };
  const closed =
    c.status === 'cleared' ||
    c.status === 'clawed_back' ||
    c.status === 'suspended';
  const mine = c.pending?.requestedBy === myId;
  return (
    <>
      <div style={page.row}>
        <h1 style={page.title}>{c.storeName}</h1>
        <Pill label={t(STATUS[c.status].key)} tone={STATUS[c.status].tone} />
      </div>
      <div style={page.columns}>
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title={t('ops.fraud.flags')}>
            {c.flags.map((f, i) => (
              <div key={`${f.rule}-${i}`} style={page.message}>
                <p style={page.body}>{t(RULE[f.rule])}</p>
                <p style={page.muted}>{f.detail}</p>
              </div>
            ))}
          </Card>
          <Card title={t('ops.fraud.history')}>
            {c.decisions.length === 0 ? (
              <p style={page.muted}>{t('ops.fraud.noDecisions')}</p>
            ) : null}
            {c.decisions.map((d) => (
              <div key={d.at + d.action} style={page.message}>
                <p style={page.body}>
                  {t('ops.fraud.decision', {
                    action: t(ACTION[d.action]),
                    amount: d.amountKobo ? formatNaira(d.amountKobo) : '',
                    outcome: t(OUTCOME[d.outcome]),
                  })}
                </p>
                <p style={page.muted}>
                  {t('ops.fraud.by', {
                    by: d.requestedBy,
                    approver: d.approvedBy ?? '',
                    at: formatDate(d.at, language, 'dateTime'),
                  })}
                </p>
                <p style={page.muted}>{d.note}</p>
              </div>
            ))}
          </Card>
        </div>
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title={t('ops.fraud.money')}>
            <p style={page.body}>
              {t('ops.fraud.heldLine', { amount: formatNaira(c.heldKobo) })}
            </p>
            <p style={page.body}>
              {t('ops.fraud.clawedLine', {
                amount: formatNaira(c.clawedBackKobo),
              })}
            </p>
            <p style={page.muted}>
              {t('ops.fraud.openedLine', {
                date: formatDate(c.openedAt, language, 'dateTime'),
                city: c.city,
              })}
            </p>
          </Card>
          {c.pending ? (
            <Card title={t('ops.fraud.awaiting')}>
              <p style={page.body}>
                {t('ops.fraud.decision', {
                  action: t(ACTION[c.pending.action]),
                  amount: c.pending.amountKobo
                    ? formatNaira(c.pending.amountKobo)
                    : '',
                  outcome: t('ops.fraud.pending'),
                })}
              </p>
              <p style={page.muted}>{c.pending.note}</p>
              {session.can('decide_fraud_actions') && !mine ? (
                <>
                  <Button
                    label={t('ops.fraud.approve')}
                    kind="secondary"
                    onPress={() => act(fraud.approve(c, myId))}
                  />
                  <Field
                    label={t('ops.fraud.rejectWhy')}
                    value={note}
                    onChange={setNote}
                  />
                  <Button
                    label={t('ops.fraud.reject')}
                    kind="danger"
                    onPress={() => act(fraud.reject(c, myId, note))}
                  />
                </>
              ) : (
                <p style={page.muted}>
                  {t(mine ? 'ops.fraud.yours' : 'ops.fraud.needsDecider')}
                </p>
              )}
            </Card>
          ) : !closed && session.can('hold_and_claw_back') ? (
            <Card title={t('ops.fraud.act')}>
              {c.status === 'open' ? (
                <>
                  <Field
                    label={t('ops.fraud.holdAmount')}
                    value={amount}
                    onChange={setAmount}
                    inputMode="numeric"
                  />
                  <Field
                    label={t('ops.fraud.why')}
                    value={note}
                    onChange={setNote}
                    hint={t('ops.ticket.noteHint')}
                  />
                  <Button
                    label={t('ops.fraud.hold')}
                    kind="danger"
                    onPress={() => act(fraud.hold(c.id, amount, note))}
                  />
                </>
              ) : (
                <>
                  <div style={page.row}>
                    {(['release_hold', 'clawback'] as const).map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setAction(a)}
                        style={{
                          ...page.navLink,
                          ...(a === action ? page.navOn : {}),
                          border: 0,
                          cursor: 'pointer',
                        }}
                      >
                        {t(ACTION[a])}
                      </button>
                    ))}
                  </div>
                  {action === 'clawback' ? (
                    <Field
                      label={t('ops.fraud.clawAmount')}
                      value={amount}
                      onChange={setAmount}
                      inputMode="numeric"
                    />
                  ) : null}
                  <Field
                    label={t('ops.fraud.why')}
                    value={note}
                    onChange={setNote}
                    hint={t('ops.fraud.twoPeople')}
                  />
                  <Button
                    label={t('ops.fraud.requestAction')}
                    onPress={() =>
                      act(fraud.request(c.id, action, amount, note))
                    }
                  />
                </>
              )}
            </Card>
          ) : null}
          {problem ? <p style={page.body}>{t(PROBLEM[problem])}</p> : null}
        </div>
      </div>
    </>
  );
}
