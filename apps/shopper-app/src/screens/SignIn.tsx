import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  Button,
  Field,
  LanguagePicker,
  color,
  fontStyle,
  space,
  useT,
  useTranslator,
} from '../../../../packages/mobile-core/src/index.js';
import { Body, Logo, Notice, Screen, TextLink } from '../ui.js';
import { displayPhone } from '../phone.js';

const CODE_LENGTH = 6;

export function SignIn({
  phone,
  setPhone,
  onSend,
  onLanguage,
  problem,
  busy,
  testVersion,
}: {
  phone: string;
  setPhone: (phone: string) => void;
  onSend: () => void;
  onLanguage: () => void;
  problem: string | null;
  busy: boolean;
  testVersion: boolean;
}) {
  const t = useT();
  const translator = useTranslator();
  const languageName =
    translator.languages().find((l) => l.code === translator.language)?.name ??
    '';
  return (
    <Screen
      footer={
        <>
          <Button
            label={t('shopper.signIn.send')}
            onPress={onSend}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
          <View style={styles.language}>
            <Body small muted>
              {t('settings.language')}
            </Body>
            <TextLink label={languageName} onPress={onLanguage} />
          </View>
        </>
      }
    >
      <View style={styles.top}>
        <Logo width={120} />
      </View>
      <Text accessibilityRole="header" style={styles.hero}>
        {t('shopper.signIn.shop')}
        <Text style={styles.amp}>{t('shopper.signIn.and')}</Text>
        {'\n'}
        {t('shopper.signIn.earn')}
        <Text style={styles.amp}>{t('shopper.signIn.and')}</Text>
        {'\n'}
        {t('shopper.signIn.enjoy')}
      </Text>
      <Body muted>{t('shopper.signIn.body')}</Body>
      {testVersion ? <Notice>{t('shopper.test.signIn')}</Notice> : null}
      <Field
        label={t('shopper.signIn.phone')}
        value={phone}
        onChange={setPhone}
        keyboard="phone-pad"
        placeholder={t('shopper.signIn.placeholder')}
        error={problem ?? undefined}
      />
    </Screen>
  );
}

// Six boxes over one hidden field, so the keyboard and paste work as in any input.
export function EnterCode({
  phone,
  onBack,
  onSubmit,
  onResend,
  problem,
  busy,
}: {
  phone: string;
  onBack: () => void;
  onSubmit: (code: string) => void;
  onResend: () => void;
  problem: string | null;
  busy: boolean;
}) {
  const t = useT();
  const [code, setCode] = useState('');
  const input = useRef<{ focus: () => void } | null>(null);
  const change = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, CODE_LENGTH);
    setCode(digits);
    if (digits.length === CODE_LENGTH) onSubmit(digits);
  };
  return (
    <Screen
      title={t('shopper.code.title')}
      onBack={onBack}
      footer={
        <Button
          label={t('action.continue')}
          onPress={() => onSubmit(code)}
          status={
            busy ? 'loading' : code.length < CODE_LENGTH ? 'empty' : 'ready'
          }
          fullWidth
        />
      }
    >
      <Body muted>
        {t('shopper.code.body', { phone: displayPhone(phone) })}
      </Body>
      <Pressable
        accessibilityLabel={t('shopper.code.label')}
        onPress={() => input.current?.focus()}
        style={styles.boxes}
      >
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <View
            key={i}
            style={[styles.box, i < code.length && styles.boxFilled]}
          >
            <Text style={styles.digit}>{code[i] ?? ''}</Text>
          </View>
        ))}
        <TextInput
          ref={(node) => {
            input.current = node;
          }}
          value={code}
          onChangeText={change}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          textContentType="oneTimeCode"
          autoFocus
          maxLength={CODE_LENGTH}
          accessibilityLabel={t('shopper.code.label')}
          style={styles.hidden}
        />
      </Pressable>
      {problem ? <Notice>{problem}</Notice> : null}
      <View style={styles.resend}>
        <Body small muted>
          {t('shopper.code.missing')}
        </Body>
        <TextLink label={t('shopper.code.resend')} onPress={onResend} />
      </View>
    </Screen>
  );
}

export function Language({ onBack }: { onBack: () => void }) {
  return (
    <Screen onBack={onBack}>
      <LanguagePicker />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { marginTop: space[6] },
  hero: {
    ...fontStyle('display', 800),
    fontSize: 40,
    lineHeight: 40,
    letterSpacing: -0.8,
    color: color.blue,
    marginTop: space[4],
  },
  amp: { color: color.yellow },
  language: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  boxes: { flexDirection: 'row', gap: space[2] },
  box: {
    flex: 1,
    height: 56,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: color.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxFilled: { borderColor: color.blue },
  digit: { ...fontStyle('text', 900), fontSize: 22, color: color.ink },
  hidden: { position: 'absolute', opacity: 0, width: 1, height: 1 },
  resend: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
