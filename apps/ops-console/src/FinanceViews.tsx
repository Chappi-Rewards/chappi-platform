'use client';
import { useEffect, useState } from 'react';
import {
  formatCount,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Pill,
  Table,
  useLanguage,
  useT,
  type Status,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import { Finance, type AuditEntry, type PayoutRun } from './finance.js';
import { page } from './styles.js';

export function PayoutRuns() {
  const t = useT();
  const language = useLanguage();
  const { finance, session } = useConsole();
  const [runs, setRuns] = useState<PayoutRun[]>([]);
  const [state, setState] = useState<Status>('loading');
  const [problem, setProblem] = useState<string | null>(null);
  const load = async () => {
    setState('loading');
    const found = await finance.runs();
    if (!found) return setState('error');
    setRuns(found);
    setState(found.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, []);
  const myId = session.me?.id ?? '';
  const approve = async (run: PayoutRun) => {
    const result = await finance.approve(run, myId);
    if (result === 'already_approved')
      return setProblem(t('ops.finance.already'));
    if (result === 'sent') return setProblem(t('ops.finance.alreadySent'));
    if (!result) return setProblem(t('state.error'));
    setProblem(null);
    await load();
  };
  return (
    <>
      <h1 style={page.title}>{t('ops.finance.title')}</h1>
      <p style={page.muted}>{t('ops.finance.body')}</p>
      {problem ? <p style={page.body}>{problem}</p> : null}
      <Card>
        <Table
          status={state}
          onRetry={load}
          rows={runs}
          rowKey={(row) => row.id}
          columns={[
            {
              key: 'date',
              header: t('ops.finance.for'),
              render: (row) => formatDate(row.forDate, language),
            },
            {
              key: 'stores',
              header: t('ops.finance.stores'),
              align: 'end',
              render: (row) => formatCount(row.stores),
            },
            {
              key: 'total',
              header: t('ops.finance.total'),
              align: 'end',
              render: (row) => formatNaira(row.totalKobo),
            },
            {
              key: 'held',
              header: t('ops.finance.held'),
              align: 'end',
              render: (row) => formatNaira(row.heldKobo),
            },
            {
              key: 'status',
              header: t('ops.merchants.status'),
              render: (row) =>
                row.status === 'sent' ? (
                  <Pill label={t('ops.finance.sent')} tone="ugu" />
                ) : (
                  <Pill
                    label={t('ops.finance.needs', { count: Finance.left(row) })}
                    tone="yellow"
                  />
                ),
            },
            {
              key: 'act',
              header: '',
              render: (row) =>
                row.status === 'sent' ? null : row.approvals.includes(myId) ? (
                  t('ops.finance.youApproved')
                ) : (
                  <Button
                    label={t('ops.finance.approve')}
                    kind="secondary"
                    onPress={() => approve(row)}
                  />
                ),
            },
          ]}
        />
      </Card>
    </>
  );
}

export function AuditLog() {
  const t = useT();
  const language = useLanguage();
  const { finance } = useConsole();
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<Status>('loading');
  const load = async (more = false) => {
    setState('loading');
    const found = await finance.auditLog(
      more ? (cursor ?? undefined) : undefined,
    );
    if (!found) return setState('error');
    const next = more ? [...rows, ...found.items] : found.items;
    setRows(next);
    setCursor(found.nextCursor);
    setState(next.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <>
      <h1 style={page.title}>{t('ops.audit.title')}</h1>
      <Card>
        <Table
          status={state}
          onRetry={() => load()}
          rows={rows}
          rowKey={(row) => `${row.at}-${row.action}-${row.target}`}
          columns={[
            {
              key: 'at',
              header: t('ops.points.when'),
              render: (row) => formatDate(row.at, language, 'dateTime'),
            },
            {
              key: 'who',
              header: t('ops.audit.who'),
              render: (row) => row.actorName,
            },
            {
              key: 'action',
              header: t('ops.audit.action'),
              render: (row) => row.action,
            },
            {
              key: 'target',
              header: t('ops.audit.target'),
              render: (row) => row.target,
            },
            {
              key: 'detail',
              header: t('ops.audit.detail'),
              render: (row) => row.detail,
            },
          ]}
        />
      </Card>
      {cursor ? (
        <Button
          label={t('ops.merchants.more')}
          kind="quiet"
          onPress={() => load(true)}
        />
      ) : null}
    </>
  );
}
