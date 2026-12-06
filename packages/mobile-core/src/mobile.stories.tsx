import type { Meta, StoryObj } from '@storybook/react-native-web-vite';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { formatCount, formatNaira } from '../../i18n/src/index.mjs';
import { Button } from './Button.js';
import { Card } from './Card.js';
import { Field } from './Field.js';
import { useT } from '../../ui/src/i18n.js';
import { LanguagePicker } from './LanguagePicker.js';
import { List } from './List.js';
import { Pill } from './Pill.js';
import { StateView, type Status } from './StateView.js';
import { SyncBadge } from './SyncBadge.js';
import { color, space, textStyle } from './theme.js';

const STATES: Status[] = ['ready', 'loading', 'empty', 'error', 'offline'];
const noop = () => undefined;

// A 390 point wide phone screen, the size the designs use.
function Phone({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.phone} contentContainerStyle={styles.screen}>
      {children}
    </ScrollView>
  );
}

function States({ render }: { render: (status: Status) => ReactNode }) {
  return (
    <Phone>
      {STATES.map((status) => (
        <View key={status}>{render(status)}</View>
      ))}
    </Phone>
  );
}

function Buttons() {
  const t = useT();
  return (
    <States
      render={(status) => (
        <Button
          label={t('action.confirm')}
          onPress={noop}
          status={status}
          fullWidth
        />
      )}
    />
  );
}

function Fields() {
  const t = useT();
  return (
    <States
      render={(status) => (
        <Field
          label={t('action.search')}
          value=""
          onChange={noop}
          hint={t('language.choose')}
          status={status}
          optional
        />
      )}
    />
  );
}

function Cards() {
  const t = useT();
  return (
    <States
      render={(status) => (
        <Card
          title={t('money.due', { amount: formatNaira(3320075000) })}
          status={status}
          onRetry={noop}
        >
          <Text style={styles.body}>{t('state.synced')}</Text>
        </Card>
      )}
    />
  );
}

function StateViews() {
  return (
    <States
      render={(status) =>
        status === 'ready' ? null : <StateView status={status} onRetry={noop} />
      }
    />
  );
}

const SALES = Array.from({ length: 500 }, (_, i) => ({
  id: `sale-${i + 1}`,
  kobo: 125000 + i * 2550,
}));

function Lists() {
  return (
    <View style={[styles.phone, { height: 640 }]}>
      <List
        data={SALES}
        keyOf={(sale) => sale.id}
        itemHeight={56}
        renderItem={(sale, index) => (
          <View style={styles.row}>
            <Text style={styles.body}>{formatCount(index + 1)}</Text>
            <Text style={styles.amount}>{formatNaira(sale.kobo)}</Text>
          </View>
        )}
      />
    </View>
  );
}

function Sync() {
  return (
    <Phone>
      <SyncBadge online syncing={false} pending={0} />
      <SyncBadge online syncing pending={4} />
      <SyncBadge online syncing={false} pending={4} />
      <SyncBadge online={false} syncing={false} pending={1} />
      <SyncBadge online={false} syncing={false} pending={0} />
    </Phone>
  );
}

function Pills() {
  const t = useT();
  return (
    <Phone>
      <Pill label={t('time.today')} />
      <Pill
        label={t('points.count', { count: 1250 })}
        tone="yellow"
        surface="lively"
      />
      <Pill
        label={t('state.synced')}
        tone="ugu"
        surface="lively"
        tilt="md"
        sticker
      />
      <Pill label={t('help.call')} tone="white" />
    </Phone>
  );
}

// Switch the language here or from the toolbar: every word changes without a restart.
function LanguageDemo() {
  const t = useT();
  return (
    <Phone>
      <LanguagePicker />
      <Card title={t('money.due', { amount: formatNaira(125000) })}>
        <Button label={t('action.continue')} onPress={noop} fullWidth />
      </Card>
      <SyncBadge online={false} syncing={false} pending={3} />
    </Phone>
  );
}

const styles = StyleSheet.create({
  phone: { width: 390, backgroundColor: color.cream, borderRadius: 24 },
  screen: { padding: space[4], gap: space[4] },
  row: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space[4],
    backgroundColor: color.white,
  },
  body: { ...textStyle('body'), color: color.ink },
  amount: { ...textStyle('body-strong'), color: color.ink },
});

const meta: Meta = { title: 'Chappi mobile' };
export default meta;
type Story = StoryObj;

export const ButtonStates: Story = { render: () => <Buttons /> };
export const FieldStates: Story = { render: () => <Fields /> };
export const CardStates: Story = { render: () => <Cards /> };
export const StateViewStates: Story = { render: () => <StateViews /> };
export const LongList: Story = { render: () => <Lists /> };
export const SyncStatus: Story = { render: () => <Sync /> };
export const PillsAndStickers: Story = { render: () => <Pills /> };
export const LanguageSwitch: Story = { render: () => <LanguageDemo /> };
