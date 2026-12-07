'use client';
import { useEffect, useState } from 'react';
import { formatDate } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  useLanguage,
  useT,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import { CHANNEL } from './Inbox.js';
import { page } from './styles.js';
import type { Ticket, TicketDetail } from './support.js';

export function TicketView({ ticketId }: { ticketId: string }) {
  const t = useT();
  const language = useLanguage();
  const { support, session } = useConsole();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [store, setStore] = useState<TicketDetail['store']>(null);
  const [failed, setFailed] = useState(false);
  const [reply, setReply] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void support.ticket(ticketId).then((found) => {
      setFailed(!found);
      setTicket(found?.ticket ?? null);
      setStore(found?.store ?? null);
    });
  }, [ticketId]);
  if (!ticket) return <StateView status={failed ? 'error' : 'loading'} />;
  const open = ticket.status === 'open';
  const act = async (
    step: Promise<Ticket | 'too_short' | null>,
    done: () => void,
  ) => {
    const result = await step;
    if (result === 'too_short') return setProblem(t('ops.ticket.tooShort'));
    if (!result) return setProblem(t('state.error'));
    setProblem(null);
    setTicket(result);
    done();
  };
  const answer = session.can('answer_support');
  return (
    <>
      <h1 style={page.title}>
        {t('ops.ticket.title', {
          from: ticket.fromName,
          subject: ticket.subject,
        })}
      </h1>
      <div style={page.row}>
        <Pill label={t(CHANNEL[ticket.channel])} tone="sky" />
        <Pill
          label={t(open ? 'ops.ticket.open' : 'ops.ticket.resolved')}
          tone={open ? 'yellow' : 'white'}
        />
      </div>
      <div style={page.columns}>
        <Card>
          {ticket.messages.map((m) => (
            <div
              key={m.at + m.text}
              style={{
                ...page.message,
                ...(m.from === 'support' ? page.fromSupport : {}),
              }}
            >
              <p style={page.muted}>
                {t('ops.ticket.byAt', {
                  name: m.authorName,
                  at: formatDate(m.at, language, 'dateTime'),
                })}
              </p>
              <p style={page.body}>{m.text}</p>
            </div>
          ))}
          {open && answer ? (
            <>
              <Field
                label={t('ops.ticket.reply')}
                value={reply}
                onChange={setReply}
              />
              <Button
                label={t('ops.ticket.send')}
                onPress={() =>
                  act(support.reply(ticket.id, reply), () => setReply(''))
                }
              />
            </>
          ) : null}
          {problem ? <p style={page.body}>{problem}</p> : null}
        </Card>
        <div style={{ display: 'grid', gap: 16 }}>
          {store ? (
            <Card title={t('ops.ticket.shop')}>
              <p style={page.body}>
                {t('ops.ticket.shopLine', {
                  name: store.name,
                  id: store.id,
                  area: store.area,
                })}
              </p>
              <p style={page.muted}>
                {store.lastSaleAt
                  ? t('ops.ticket.lastSale', {
                      at: formatDate(store.lastSaleAt, language, 'dateTime'),
                    })
                  : t('ops.ticket.noSale')}
              </p>
              <p style={page.muted}>
                {t('ops.ticket.salesToday', { count: store.salesToday })}
              </p>
            </Card>
          ) : null}
          <Card
            title={t(
              open ? 'ops.ticket.resolveTitle' : 'ops.ticket.resolution',
            )}
          >
            {open && answer ? (
              <>
                <Field
                  label={t('ops.ticket.note')}
                  value={note}
                  onChange={setNote}
                  hint={t('ops.ticket.noteHint')}
                />
                <Button
                  label={t('ops.ticket.resolve')}
                  kind="secondary"
                  onPress={() =>
                    act(support.resolve(ticket.id, note), () => setNote(''))
                  }
                />
              </>
            ) : (
              <p style={page.body}>{ticket.resolution ?? ''}</p>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
