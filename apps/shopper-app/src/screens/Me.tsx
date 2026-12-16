import { StyleSheet, Text, View } from 'react-native';
import {
  Button,
  color,
  fontStyle,
  space,
  useT,
  useTranslator,
} from '../../../../packages/mobile-core/src/index.js';
import type { Account } from '../api.js';
import type { IconName } from '../icons.js';
import { displayPhone } from '../phone.js';
import { Body, Panel, Row, Screen } from '../ui.js';

export interface MeLink {
  icon: IconName;
  title: string;
  detail: string;
  action: string;
  onPress: () => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Me({
  account,
  links,
  onLanguage,
  onSignOut,
  signingOut,
}: {
  account: Account;
  links: MeLink[];
  onLanguage: () => void;
  onSignOut: () => void;
  signingOut: boolean;
}) {
  const t = useT();
  const translator = useTranslator();
  const language =
    translator.languages().find((l) => l.code === translator.language)?.name ??
    '';
  return (
    <Screen
      title={t('shopper.me.title')}
      footer={
        <Button
          label={t('shopper.me.signOut')}
          onPress={onSignOut}
          kind="danger"
          status={signingOut ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Panel style={styles.person}>
        <View style={styles.avatar}>
          <Text style={styles.initials}>{initials(account.name)}</Text>
        </View>
        <View style={styles.personText}>
          <Body strong>{account.name}</Body>
          <Body small muted>
            {displayPhone(account.phone)}
          </Body>
        </View>
      </Panel>
      <View>
        <Row
          icon="globe"
          title={t('settings.language')}
          detail={language}
          note={t('shopper.me.change')}
          onPress={onLanguage}
        />
        {links.map((link) => (
          <Row
            key={link.title}
            icon={link.icon}
            title={link.title}
            detail={link.detail}
            note={link.action}
            onPress={link.onPress}
          />
        ))}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: color.yellow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    ...fontStyle('text', 900),
    fontSize: 16,
    color: color['blue-deep'],
  },
  personText: { flex: 1 },
});
