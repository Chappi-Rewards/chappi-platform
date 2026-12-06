import type { Meta, StoryObj } from '@storybook/react-vite';
import type { ReactNode } from 'react';
import { formatNaira } from '../../i18n/src/index.mjs';
import { Button } from './Button.js';
import { Card } from './Card.js';
import { Field } from './Field.js';
import { useT } from './i18n.js';
import { LanguagePicker } from './LanguagePicker.js';
import { Pill, RoutePill } from './Pill.js';
import { StateView, type Status } from './StateView.js';
import { Table } from './Table.js';

const STATES: Status[] = ['ready', 'loading', 'empty', 'error', 'offline'];
const noop = () => undefined;

function Grid({ render }: { render: (status: Status) => ReactNode }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
        gap: 24,
      }}
    >
      {STATES.map((status) => (
        <div key={status} data-status={status}>
          {render(status)}
        </div>
      ))}
    </div>
  );
}

interface Payout {
  id: string;
  day: string;
  amount: number;
}
const PAYOUTS: Payout[] = [
  { id: 'p1', day: '2026-12-05T09:00:00Z', amount: 3320075000 },
  { id: 'p2', day: '2026-12-04T09:00:00Z', amount: 125050 },
];

function Buttons() {
  const t = useT();
  return (
    <Grid
      render={(status) => (
        <Button label={t('action.confirm')} onPress={noop} status={status} />
      )}
    />
  );
}

function Fields() {
  const t = useT();
  return (
    <Grid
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
    <Grid
      render={(status) => (
        <Card
          title={t('money.due', { amount: formatNaira(125000) })}
          status={status}
          onRetry={noop}
        >
          {t('state.synced')}
        </Card>
      )}
    />
  );
}

function Tables() {
  const t = useT();
  return (
    <Grid
      render={(status) => (
        <Table<Payout>
          status={status}
          onRetry={noop}
          rows={status === 'empty' ? [] : PAYOUTS}
          rowKey={(row) => row.id}
          onRowPress={noop}
          columns={[
            {
              key: 'day',
              header: t('time.today'),
              render: (row) => row.day.slice(0, 10),
            },
            {
              key: 'amount',
              header: t('money.due', { amount: '' }),
              align: 'end',
              render: (row) => formatNaira(row.amount),
            },
          ]}
        />
      )}
    />
  );
}

function States() {
  return (
    <Grid
      render={(status) =>
        status === 'ready' ? null : <StateView status={status} onRetry={noop} />
      }
    />
  );
}

function Pills() {
  const t = useT();
  return (
    <div
      style={{
        display: 'flex',
        gap: 24,
        flexWrap: 'wrap',
        alignItems: 'center',
      }}
    >
      <Pill label={t('time.today')} />
      <Pill
        label={t('points.count', { count: 1250 })}
        tone="yellow"
        surface="lively"
        tilt="sm"
      />
      <Pill
        label={t('state.synced')}
        tone="ugu"
        surface="lively"
        tilt="md"
        sticker
      />
      <Pill label={t('help.call')} tone="white" />
      <RoutePill
        steps={[t('action.search'), t('action.confirm'), t('action.done')]}
      />
    </div>
  );
}

// Switch the language here or from the toolbar: every word on this screen changes at once.
function LanguageDemo() {
  const t = useT();
  return (
    <div style={{ display: 'grid', gap: 24, maxWidth: 420 }}>
      <LanguagePicker />
      <Card title={t('money.due', { amount: formatNaira(125000) })}>
        <Button label={t('action.continue')} onPress={noop} fullWidth />
      </Card>
      <StateView status="offline" />
    </div>
  );
}

const meta: Meta = { title: 'Chappi' };
export default meta;
type Story = StoryObj;

export const ButtonStates: Story = { render: () => <Buttons /> };
export const FieldStates: Story = { render: () => <Fields /> };
export const CardStates: Story = { render: () => <Cards /> };
export const TableStates: Story = { render: () => <Tables /> };
export const StateViews: Story = { render: () => <States /> };
export const PillsAndStickers: Story = { render: () => <Pills /> };
export const LanguageSwitch: Story = { render: () => <LanguageDemo /> };
