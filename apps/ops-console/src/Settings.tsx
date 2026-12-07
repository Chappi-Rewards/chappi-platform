'use client';
import { useEffect, useState } from 'react';
import type { components } from '../../../packages/contracts/src/schema.js';
import {
  Card,
  StateView,
  Table,
  useT,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import { page } from './styles.js';

type Settings = components['schemas']['OpsSettings'];

const ROLE = {
  ops_support: 'ops.role.support',
  ops_fraud: 'ops.role.fraud',
  ops_finance: 'ops.role.finance',
  ops_admin: 'ops.role.admin',
} as const;

// Action codes in words; an action the pack does not know shows as its code.
export const ACTION: Record<string, string> = {
  view_merchants: 'ops.action.viewMerchants',
  view_shoppers: 'ops.action.viewShoppers',
  note_merchants: 'ops.action.noteMerchants',
  answer_support: 'ops.action.answerSupport',
  complete_data_requests: 'ops.action.dataRequests',
  review_catalogue: 'ops.action.catalogue',
  hold_and_claw_back: 'ops.action.hold',
  decide_fraud_actions: 'ops.action.decide',
  suspend_merchants: 'ops.action.suspend',
  approve_payout_runs: 'ops.action.payouts',
  assign_ride_alongs: 'ops.action.rideAlongs',
  complete_launch_checklist: 'ops.action.checklist',
  read_audit_log: 'ops.action.auditLog',
};

const show = (value: Settings['params'][number]['value']) =>
  Array.isArray(value) ? value.join(', ') : String(value);

// The launch parameters, read-only (they change only in packages/config/params.ts), and what
// each ops role can do.
export function SettingsView() {
  const t = useT();
  const { settings } = useConsole();
  const [data, setData] = useState<Settings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    void settings().then((s) => {
      setFailed(!s);
      setData(s);
    });
  }, []);
  if (!data) return <StateView status={failed ? 'error' : 'loading'} />;
  const word = (code: string) =>
    ACTION[code] ? t(ACTION[code] as 'ops.action.viewMerchants') : code;
  return (
    <>
      <h1 style={page.title}>{t('ops.settings.title')}</h1>
      <Card title={t('ops.settings.roles')}>
        {data.roles.map((r) => (
          <div key={r.role} style={page.message}>
            <p style={page.body}>
              {t('ops.settings.role', {
                role: t(ROLE[r.role]),
                count: r.people,
              })}
            </p>
            <p style={page.muted}>{r.canDo.map(word).join(', ')}</p>
          </div>
        ))}
      </Card>
      <Card title={t('ops.settings.params')}>
        <p style={page.muted}>{t('ops.settings.paramsBody')}</p>
        <Table
          rows={data.params}
          rowKey={(row) => row.name}
          columns={[
            {
              key: 'name',
              header: t('ops.settings.name'),
              render: (row) => row.name,
            },
            {
              key: 'value',
              header: t('ops.settings.value'),
              align: 'end',
              render: (row) => show(row.value),
            },
          ]}
        />
      </Card>
    </>
  );
}
