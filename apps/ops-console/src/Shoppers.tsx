'use client';
import { useEffect, useState } from 'react';
import { formatCount, formatDate } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  Table,
  useLanguage,
  useT,
  type Status,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import type { DataRequest, OpsShopper, PointsHistory } from './people.js';
import { page } from './styles.js';

const MOVEMENT = {
  opening_balance: 'ops.points.opening',
  earned: 'ops.points.earned',
  brand_earned: 'ops.points.brand',
  redeemed: 'ops.points.redeemed',
  bill_purchase: 'ops.points.bill',
} as const satisfies Record<PointsHistory['items'][number]['kind'], string>;

export function Shoppers() {
  const t = useT();
  const language = useLanguage();
  const { people, session } = useConsole();
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState<OpsShopper[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<OpsShopper | null>(null);
  const [history, setHistory] = useState<PointsHistory | null>(null);
  const [requests, setRequests] = useState<DataRequest[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const canComplete = session.can('complete_data_requests');
  const loadRequests = async () => setRequests(await people.dataRequests());
  useEffect(() => {
    if (canComplete) void loadRequests();
  }, []);
  const search = async () => {
    const result = await people.findShoppers(phone);
    setChosen(null);
    if (result === 'invalid_phone')
      return setProblem(t('ops.signIn.invalidPhone'));
    setProblem(result ? null : t('state.error'));
    setFound(result);
  };
  const open = async (s: OpsShopper) => {
    setChosen(s);
    setHistory(await people.points(s.shopperId));
  };
  const complete = async (r: DataRequest) => {
    const result = await people.completeDataRequest(r.id, notes[r.id] ?? '');
    if (result === 'too_short') return setProblem(t('ops.ticket.tooShort'));
    if (!result) return setProblem(t('state.error'));
    setProblem(null);
    await loadRequests();
  };
  const tableState: Status = !found
    ? 'empty'
    : found.length === 0
      ? 'empty'
      : 'ready';
  return (
    <>
      <h1 style={page.title}>{t('ops.shoppers.title')}</h1>
      <div style={page.row}>
        <Field
          label={t('ops.shoppers.search')}
          value={phone}
          onChange={setPhone}
          inputMode="tel"
          hint={t('ops.shoppers.hint')}
        />
        <Button label={t('ops.shoppers.find')} onPress={search} />
      </div>
      {problem ? <p style={page.body}>{problem}</p> : null}
      <Card>
        <Table
          status={tableState}
          rows={found ?? []}
          rowKey={(row) => row.shopperId}
          onRowPress={open}
          columns={[
            {
              key: 'name',
              header: t('ops.shoppers.shopper'),
              render: (row) =>
                t('ops.shoppers.nameLine', {
                  name: row.name,
                  last4: row.phoneLast4,
                }),
            },
            {
              key: 'points',
              header: t('ops.shoppers.points'),
              align: 'end',
              render: (row) => formatCount(row.points),
            },
            {
              key: 'joined',
              header: t('ops.shoppers.joined'),
              render: (row) => formatDate(row.joinedOn, language),
            },
          ]}
        />
      </Card>
      {chosen ? (
        <Card title={t('ops.shoppers.history', { name: chosen.name })}>
          {!history ? (
            <StateView status="loading" />
          ) : (
            <Table
              rows={history.items}
              rowKey={(row) => `${row.at}-${row.reference ?? row.kind}`}
              columns={[
                {
                  key: 'at',
                  header: t('ops.points.when'),
                  render: (row) => formatDate(row.at, language, 'dateTime'),
                },
                {
                  key: 'kind',
                  header: t('ops.points.what'),
                  render: (row) => t(MOVEMENT[row.kind]),
                },
                {
                  key: 'store',
                  header: t('ops.points.where'),
                  render: (row) => row.storeName ?? '',
                },
                {
                  key: 'points',
                  header: t('ops.shoppers.points'),
                  align: 'end',
                  render: (row) => formatCount(row.points),
                },
              ]}
            />
          )}
        </Card>
      ) : null}
      {canComplete && requests ? (
        <Card title={t('ops.requests.title')}>
          {requests.filter((r) => r.status === 'received').length === 0 ? (
            <p style={page.muted}>{t('ops.requests.none')}</p>
          ) : null}
          {requests
            .filter((r) => r.status === 'received')
            .map((r) => (
              <div key={r.id} style={page.message}>
                <p style={page.body}>
                  {t(
                    r.kind === 'access'
                      ? 'ops.requests.access'
                      : 'ops.requests.deletion',
                    {
                      id: r.shopperId,
                      date: formatDate(r.requestedAt, language),
                    },
                  )}
                </p>
                <Field
                  label={t('ops.ticket.note')}
                  value={notes[r.id] ?? ''}
                  onChange={(v) => setNotes({ ...notes, [r.id]: v })}
                />
                <Button
                  label={t('ops.requests.complete')}
                  kind="secondary"
                  onPress={() => complete(r)}
                />
              </div>
            ))}
        </Card>
      ) : null}
    </>
  );
}
