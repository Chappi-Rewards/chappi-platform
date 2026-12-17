'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Card,
  Pill,
  Table,
  useT,
  type Status,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import { page } from './styles.js';
import { waitingMinutes, type Ticket, type TicketStatus } from './support.js';

export const CHANNEL = {
  app: 'ops.channel.app',
  whatsapp: 'ops.channel.whatsapp',
  phone: 'ops.channel.phone',
  portal: 'ops.channel.portal',
} as const satisfies Record<Ticket['channel'], string>;

export function Inbox() {
  const t = useT();
  const router = useRouter();
  const { support } = useConsole();
  const [status, setStatus] = useState<TicketStatus>('open');
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [state, setState] = useState<Status>('loading');
  const load = async () => {
    setState('loading');
    const found = await support.inbox(status);
    setTickets(found);
    setState(!found ? 'error' : found.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, [status]);
  const now = Date.now();
  return (
    <>
      <h1 style={page.title}>{t('ops.support.title')}</h1>
      <div style={page.row}>
        {(['open', 'resolved'] as const).map((s) => (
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
            {t(s === 'open' ? 'ops.support.open' : 'ops.support.resolved', {
              count: s === status ? (tickets?.length ?? 0) : 0,
            })}
          </button>
        ))}
      </div>
      <Card>
        <Table
          status={state}
          onRetry={load}
          rows={tickets ?? []}
          rowKey={(row) => row.id}
          onRowPress={(row) => router.push(`/support/view/?id=${row.id}`)}
          columns={[
            {
              key: 'from',
              header: t('ops.support.from'),
              render: (row) => row.fromName,
            },
            {
              key: 'channel',
              header: t('ops.support.channel'),
              render: (row) => (
                <Pill label={t(CHANNEL[row.channel])} tone="sky" />
              ),
            },
            {
              key: 'about',
              header: t('ops.support.about'),
              render: (row) => row.subject,
            },
            {
              key: 'waiting',
              header: t('ops.support.waiting'),
              align: 'end',
              render: (row) => {
                const minutes = waitingMinutes(row, now);
                return minutes === null
                  ? t('ops.support.answered')
                  : t('ops.support.minutes', { count: minutes });
              },
            },
          ]}
        />
      </Card>
    </>
  );
}
