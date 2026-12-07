import { useEffect, useState } from 'react';
import {
  COLLECTIONS_FEE_BPS,
  MERCHANT_MONTHLY_FEE_CAP_BPS,
  MERCHANT_SUPPORT_MAX_MINUTES,
  OFFLINE_SALE_VERIFICATION_MAX_HOURS,
  ONLINE_ORDER_COMMISSION_BPS,
  REWARDS_FEE_BPS,
  SALE_QR_EXPIRY_MINUTES,
} from '../../../../packages/config/params.js';
import {
  formatBps,
  formatDate,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Support, Ticket } from '../support.js';
import { Body, Row, Screen } from '../ui.js';

export type Question = 'payout' | 'fees' | 'points' | 'offline';

const QUESTIONS: {
  value: Question;
  key:
    | 'merchant.help.qPayout'
    | 'merchant.help.qFees'
    | 'merchant.help.qPoints'
    | 'merchant.help.qOffline';
  short:
    | 'merchant.help.sPayout'
    | 'merchant.help.sFees'
    | 'merchant.help.sPoints'
    | 'merchant.help.sOffline';
}[] = [
  {
    value: 'payout',
    key: 'merchant.help.qPayout',
    short: 'merchant.help.sPayout',
  },
  { value: 'fees', key: 'merchant.help.qFees', short: 'merchant.help.sFees' },
  {
    value: 'points',
    key: 'merchant.help.qPoints',
    short: 'merchant.help.sPoints',
  },
  {
    value: 'offline',
    key: 'merchant.help.qOffline',
    short: 'merchant.help.sOffline',
  },
];

export function HelpScreen({
  onQuestion,
  onChat,
}: {
  onQuestion: (q: Question) => void;
  onChat: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('merchant.help.title')}
      footer={
        <Button label={t('merchant.help.chat')} onPress={onChat} fullWidth />
      }
    >
      <Body muted>
        {t('merchant.help.answerTime', {
          minutes: MERCHANT_SUPPORT_MAX_MINUTES,
        })}
      </Body>
      {QUESTIONS.map((q) => (
        <Row
          key={q.value}
          title={t(q.key)}
          detail={t(q.short, { cap: formatBps(MERCHANT_MONTHLY_FEE_CAP_BPS) })}
          onPress={() => onQuestion(q.value)}
        />
      ))}
    </Screen>
  );
}

// Answers built from the launch parameters, so they always match what Chappi actually does.
export function HelpAnswer({
  question,
  onChat,
}: {
  question: Question;
  onChat: () => void;
}) {
  const t = useT();
  const q = QUESTIONS.find((x) => x.value === question)!;
  const answer = {
    payout: [t('merchant.help.aPayout')],
    fees: [
      t('merchant.help.aFees', {
        rewards: formatBps(REWARDS_FEE_BPS),
        orders: formatBps(ONLINE_ORDER_COMMISSION_BPS),
        collections: formatBps(COLLECTIONS_FEE_BPS),
      }),
      t('merchant.help.aFeesCap', {
        cap: formatBps(MERCHANT_MONTHLY_FEE_CAP_BPS),
      }),
    ],
    points: [t('merchant.help.aPoints', { minutes: SALE_QR_EXPIRY_MINUTES })],
    offline: [
      t('merchant.help.aOffline', {
        hours: OFFLINE_SALE_VERIFICATION_MAX_HOURS,
      }),
    ],
  }[question];
  return (
    <Screen
      title={t(q.key)}
      footer={
        <Button
          label={t('merchant.help.still')}
          onPress={onChat}
          kind="secondary"
          fullWidth
        />
      }
    >
      {answer.map((line) => (
        <Body key={line}>{line}</Body>
      ))}
    </Screen>
  );
}

export function SupportChat({ support }: { support: Support }) {
  const t = useT();
  const language = useLanguage();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void support.tickets().then((items) => {
      setTicket(items?.find((x) => x.status === 'open') ?? null);
      setLoaded(true);
    });
  }, []);
  const send = async () => {
    setBusy(true);
    const result = ticket
      ? await support.reply(ticket.id, text)
      : await support.ask(text);
    setBusy(false);
    if (!result || result === 'too_short') return setProblem(true);
    setProblem(false);
    setTicket(result);
    setText('');
  };
  return (
    <Screen
      title={t('merchant.help.chatTitle')}
      footer={
        <>
          <Field
            label={t('merchant.help.message')}
            value={text}
            onChange={setText}
            error={problem ? t('merchant.help.tooShort') : undefined}
          />
          <Button
            label={t('merchant.help.send')}
            onPress={send}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        </>
      }
    >
      {!loaded ? (
        <StateView status="loading" />
      ) : !ticket ? (
        <Body>
          {t('merchant.help.chatIntro', {
            minutes: MERCHANT_SUPPORT_MAX_MINUTES,
          })}
        </Body>
      ) : (
        ticket.messages.map((m) => (
          <Card
            key={m.at + m.text}
            tone={m.from === 'support' ? 'tint' : 'white'}
            title={m.from === 'support' ? m.authorName : t('merchant.help.you')}
          >
            <Body>{m.text}</Body>
            <Body muted>{formatDate(m.at, language, 'time')}</Body>
          </Card>
        ))
      )}
    </Screen>
  );
}
