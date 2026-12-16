import { useState } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import {
  Button,
  Field,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/index.mjs';
import {
  POINT_EXPIRY_MONTHS,
  POINT_VALUE_KOBO,
  TRANSACTION_PIN_LOCK_MINUTES,
  TRANSACTION_PIN_MAX_ATTEMPTS,
} from '../../../../packages/config/params.js';
import type { SupportTicket } from '../api.js';
import { Icon } from '../icons.js';
import { Body, Done, Notice, Row, Screen } from '../ui.js';

// Set the transaction PIN, or change it with the current one.
export function Pin({
  pinSet,
  busy,
  problem,
  onSave,
  onBack,
}: {
  pinSet: boolean;
  busy: boolean;
  problem: string | null;
  onSave: (pin: string, current?: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = () => {
    const four = /^\d{4}$/;
    if (!four.test(pin) || (pinSet && !four.test(current)))
      return setInvalid(t('shopper.pin.four'));
    if (pin !== again) return setInvalid(t('shopper.pin.mismatch'));
    setInvalid(null);
    onSave(pin, pinSet ? current : undefined);
  };
  return (
    <Screen
      title={pinSet ? t('shopper.pin.change') : t('shopper.pin.set')}
      onBack={onBack}
      footer={
        <Button
          label={t('shopper.pin.save')}
          onPress={save}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body small muted>
        {t('shopper.pin.about', {
          tries: TRANSACTION_PIN_MAX_ATTEMPTS,
          minutes: TRANSACTION_PIN_LOCK_MINUTES,
        })}
      </Body>
      {pinSet ? (
        <Field
          label={t('shopper.pin.current')}
          value={current}
          onChange={setCurrent}
          keyboard="number-pad"
          secure
        />
      ) : null}
      <Field
        label={t('shopper.pin.new')}
        value={pin}
        onChange={setPin}
        keyboard="number-pad"
        secure
      />
      <Field
        label={t('shopper.pin.repeat')}
        value={again}
        onChange={setAgain}
        keyboard="number-pad"
        secure
      />
      {invalid || problem ? <Notice>{invalid ?? problem}</Notice> : null}
    </Screen>
  );
}

export type Question = 'points' | 'missing' | 'expiry' | 'orders';
const QUESTIONS: Question[] = ['missing', 'points', 'expiry', 'orders'];

export function Help({
  onChat,
  onWhatsApp,
  onCall,
  onAnswer,
  onBack,
}: {
  onChat: () => void;
  onWhatsApp: () => void;
  onCall: () => void;
  onAnswer: (question: Question) => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen title={t('shopper.help.title')} onBack={onBack}>
      <View style={styles.tiles}>
        <Pressable
          accessibilityRole="button"
          onPress={onWhatsApp}
          style={[styles.tile, styles.tileGreen]}
        >
          <Icon name="chat" tint={color.ink} />
          <Text style={styles.tileText}>{t('help.whatsapp')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onCall}
          style={styles.tile}
        >
          <Icon name="phone" tint={color['blue-deep']} />
          <Text style={styles.tileText}>{t('help.call')}</Text>
        </Pressable>
      </View>
      <Row
        icon="chat"
        title={t('shopper.help.chat')}
        detail={t('shopper.help.chatDetail')}
        note={t('shopper.help.open')}
        onPress={onChat}
      />
      <View>
        {QUESTIONS.map((q) => (
          <Row
            key={q}
            title={t(`shopper.help.q.${q}`)}
            note={t('shopper.help.read')}
            onPress={() => onAnswer(q)}
          />
        ))}
      </View>
    </Screen>
  );
}

export function HelpAnswer({
  question,
  onChat,
  onBack,
}: {
  question: Question;
  onChat: () => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t(`shopper.help.q.${question}`)}
      onBack={onBack}
      footer={
        <Button
          label={t('shopper.help.still')}
          onPress={onChat}
          kind="quiet"
          fullWidth
        />
      }
    >
      <Body>
        {t(`shopper.help.a.${question}`, {
          value: formatNaira(POINT_VALUE_KOBO),
          months: POINT_EXPIRY_MONTHS,
        })}
      </Body>
    </Screen>
  );
}

// The shopper's conversation with Chappi support, one ticket at a time.
export function HelpChat({
  ticket,
  busy,
  onSend,
  onBack,
}: {
  ticket: SupportTicket | null;
  busy: boolean;
  onSend: (text: string) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <Screen
      title={t('shopper.help.chatTitle')}
      onBack={onBack}
      footer={
        <>
          <Field
            label={t('shopper.help.message')}
            value={text}
            onChange={setText}
          />
          <Button
            label={t('shopper.help.send')}
            onPress={() => {
              if (!text.trim()) return;
              onSend(text.trim());
              setText('');
            }}
            status={busy ? 'loading' : text.trim() ? 'ready' : 'empty'}
            fullWidth
          />
        </>
      }
    >
      <View style={[styles.bubble, styles.them]}>
        <Body small>{t('shopper.help.hello')}</Body>
      </View>
      {ticket?.messages.map((m, i) => (
        <View
          key={`${m.at}-${i}`}
          style={[
            styles.bubble,
            m.from === 'customer' ? styles.me : styles.them,
          ]}
        >
          <Body small tint={m.from === 'customer' ? color.white : color.ink}>
            {m.text}
          </Body>
        </View>
      ))}
      {ticket?.status === 'resolved' ? (
        <Body small muted center>
          {t('shopper.help.resolved')}
        </Body>
      ) : null}
    </Screen>
  );
}

export type ConsentPurpose = 'marketing' | 'credit_data_share';
const PURPOSES: ConsentPurpose[] = ['marketing', 'credit_data_share'];

// Privacy and consent (design SConsent): what the shopper shares, a copy of their data, or
// deleting the account.
export function Privacy({
  consents,
  points,
  busy,
  onConsent,
  onDownload,
  onDelete,
  onBack,
}: {
  consents: Record<string, boolean>;
  points: number;
  busy: boolean;
  onConsent: (purpose: ConsentPurpose, granted: boolean) => void;
  onDownload: () => void;
  onDelete: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const [confirm, setConfirm] = useState(false);
  if (confirm)
    return (
      <Screen
        title={t('shopper.data.deleteTitle')}
        onBack={() => setConfirm(false)}
        footer={
          <>
            <Button
              label={t('shopper.data.spendFirst')}
              onPress={onBack}
              kind="quiet"
              fullWidth
            />
            <Button
              label={t('shopper.data.delete')}
              onPress={onDelete}
              kind="danger"
              status={busy ? 'loading' : 'ready'}
              fullWidth
            />
          </>
        }
      >
        <Body>
          {t('shopper.data.deleteBody', { points: formatCount(points) })}
        </Body>
      </Screen>
    );
  return (
    <Screen
      title={t('shopper.data.title')}
      onBack={onBack}
      footer={
        <>
          <Button
            label={t('shopper.data.download')}
            onPress={onDownload}
            kind="quiet"
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
          <Button
            label={t('shopper.data.delete')}
            onPress={() => setConfirm(true)}
            kind="danger"
            fullWidth
          />
        </>
      }
    >
      <Body small muted>
        {t('shopper.data.body')}
      </Body>
      {PURPOSES.map((purpose) => {
        const on = consents[purpose] ?? false;
        return (
          <View key={purpose} style={[styles.consent, on && styles.consentOn]}>
            <View style={styles.consentText}>
              <Body strong small>
                {t(`shopper.consent.${purpose}`)}
              </Body>
              <Body small muted>
                {on ? t('shopper.consent.on') : t('shopper.consent.off')}
              </Body>
            </View>
            <Switch
              value={on}
              onValueChange={(granted) => onConsent(purpose, granted)}
              accessibilityLabel={t(`shopper.consent.${purpose}`)}
              trackColor={{ true: color.blue, false: color.line }}
            />
          </View>
        );
      })}
    </Screen>
  );
}

// Where the terms of use and the privacy policy are published.
export function Terms({
  onOpen,
  onBack,
}: {
  onOpen: (which: 'terms' | 'privacy') => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen title={t('shopper.terms.title')} onBack={onBack}>
      <Body small muted>
        {t('shopper.terms.body')}
      </Body>
      <Row
        icon="doc"
        title={t('shopper.terms.terms')}
        note={t('shopper.help.read')}
        onPress={() => onOpen('terms')}
      />
      <Row
        icon="shield"
        title={t('shopper.terms.privacy')}
        note={t('shopper.help.read')}
        onPress={() => onOpen('privacy')}
      />
    </Screen>
  );
}

export function DataDone({
  kind,
  onBack,
}: {
  kind: 'access' | 'deletion';
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      footer={<Button label={t('action.back')} onPress={onBack} fullWidth />}
    >
      <Done
        title={t('shopper.data.doneTitle')}
        body={
          kind === 'access'
            ? t('shopper.data.doneAccess')
            : t('shopper.data.doneDeletion')
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  bubble: { borderRadius: 14, padding: space[3], maxWidth: '82%' },
  them: { backgroundColor: color['blue-tint'], alignSelf: 'flex-start' },
  me: { backgroundColor: color.blue, alignSelf: 'flex-end' },
  tiles: { flexDirection: 'row', gap: space[3] },
  tile: {
    flex: 1,
    minHeight: 84,
    borderRadius: 14,
    backgroundColor: color['blue-tint'],
    padding: space[3],
    justifyContent: 'space-between',
  },
  tileGreen: { backgroundColor: color.ugu },
  tileText: { ...fontStyle('text', 900), fontSize: 14, color: color.ink },
  consent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    borderWidth: 1.5,
    borderColor: color.line,
    borderRadius: 14,
    padding: space[3],
  },
  consentOn: { borderColor: color.blue, backgroundColor: color['blue-tint'] },
  consentText: { flex: 1 },
});
