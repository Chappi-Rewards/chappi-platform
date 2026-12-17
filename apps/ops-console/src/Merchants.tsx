'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MERCHANT_MONTHLY_FEE_CAP_BPS } from '../../../packages/config/params.js';
import {
  formatBps,
  formatDate,
  formatNaira,
} from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  Pill,
  StateView,
  Table,
  useLanguage,
  useT,
  type Status,
} from '../../../packages/ui/src/index.js';
import { useConsole } from './console.js';
import {
  feeShareBps,
  type MerchantProfile,
  type OpsMerchant,
} from './people.js';
import { page } from './styles.js';

const IDENTITY = {
  verified: 'ops.merchant.idVerified',
  pending: 'ops.merchant.idPending',
  failed: 'ops.merchant.idFailed',
} as const satisfies Record<OpsMerchant['identityStatus'], string>;

function StatusPill({ merchant }: { merchant: OpsMerchant }) {
  const t = useT();
  return merchant.status === 'suspended' ? (
    <Pill label={t('ops.merchant.suspended')} tone="jollof" />
  ) : merchant.openCases > 0 ? (
    <Pill
      label={t('ops.merchant.cases', { count: merchant.openCases })}
      tone="yellow"
    />
  ) : (
    <Pill label={t('ops.merchant.active')} tone="ugu" />
  );
}

export function Merchants() {
  const t = useT();
  const router = useRouter();
  const { people } = useConsole();
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<OpsMerchant[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<Status>('loading');
  const load = async (more = false) => {
    setState('loading');
    const page = await people.merchants(
      search,
      more ? (cursor ?? undefined) : undefined,
    );
    if (!page) return setState('error');
    const next = more ? [...rows, ...page.items] : page.items;
    setRows(next);
    setCursor(page.nextCursor);
    setState(next.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, [search]);
  return (
    <>
      <h1 style={page.title}>{t('ops.merchants.title')}</h1>
      <Field
        label={t('ops.merchants.search')}
        value={search}
        onChange={setSearch}
        inputMode="search"
      />
      <Card>
        <Table
          status={state}
          onRetry={() => load()}
          rows={rows}
          rowKey={(row) => row.storeId}
          onRowPress={(row) => router.push(`/merchants/view/?id=${row.storeId}`)}
          columns={[
            {
              key: 'shop',
              header: t('ops.merchants.shop'),
              render: (row) => row.name,
            },
            {
              key: 'owner',
              header: t('ops.merchants.owner'),
              render: (row) => row.ownerName,
            },
            {
              key: 'area',
              header: t('ops.merchants.area'),
              render: (row) => row.area,
            },
            {
              key: 'status',
              header: t('ops.merchants.status'),
              render: (row) => <StatusPill merchant={row} />,
            },
            {
              key: 'identity',
              header: t('ops.merchants.identity'),
              render: (row) => t(IDENTITY[row.identityStatus]),
            },
          ]}
        />
      </Card>
      {cursor ? (
        <Button
          label={t('ops.merchants.more')}
          kind="quiet"
          onPress={() => load(true)}
        />
      ) : null}
    </>
  );
}

export function MerchantProfileView({ storeId }: { storeId: string }) {
  const t = useT();
  const language = useLanguage();
  const { people, session } = useConsole();
  const [profile, setProfile] = useState<MerchantProfile | null>(null);
  const [failed, setFailed] = useState(false);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    void people.merchant(storeId).then((p) => {
      setFailed(!p);
      setProfile(p);
    });
  }, [storeId]);
  if (!profile) return <StateView status={failed ? 'error' : 'loading'} />;
  const m = profile.merchant;
  const act = async (
    step: Promise<MerchantProfile | 'too_short' | null>,
    done: () => void,
  ) => {
    const result = await step;
    if (result === 'too_short') return setProblem(t('ops.ticket.tooShort'));
    if (!result) return setProblem(t('state.error'));
    setProblem(null);
    setProfile(result);
    done();
  };
  const suspended = m.status === 'suspended';
  return (
    <>
      <div style={page.row}>
        <h1 style={page.title}>{m.name}</h1>
        <StatusPill merchant={m} />
      </div>
      <div style={page.columns}>
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title={t('ops.merchant.month')}>
            <p style={page.body}>
              {t('ops.merchant.sales', {
                amount: formatNaira(profile.monthSalesKobo),
              })}
            </p>
            <p style={page.muted}>
              {t('ops.merchant.fees', {
                amount: formatNaira(profile.monthFeesKobo),
                share: formatBps(
                  feeShareBps(profile.monthFeesKobo, profile.monthSalesKobo),
                ),
                cap: formatBps(MERCHANT_MONTHLY_FEE_CAP_BPS),
              })}
            </p>
            <p style={page.muted}>
              {t('ops.merchant.owed', {
                amount: formatNaira(profile.creditOwedKobo),
              })}
            </p>
          </Card>
          <Card title={t('ops.merchant.notes')}>
            {profile.notes.length === 0 ? (
              <p style={page.muted}>{t('ops.merchant.noNotes')}</p>
            ) : null}
            {profile.notes.map((n) => (
              <div key={n.at + n.text} style={page.message}>
                <p style={page.muted}>
                  {t('ops.ticket.byAt', {
                    name: n.authorName,
                    at: formatDate(n.at, language, 'dateTime'),
                  })}
                </p>
                <p style={page.body}>{n.text}</p>
              </div>
            ))}
            {session.can('note_merchants') ? (
              <>
                <Field
                  label={t('ops.merchant.addNote')}
                  value={note}
                  onChange={setNote}
                />
                <Button
                  label={t('ops.merchant.saveNote')}
                  kind="quiet"
                  onPress={() =>
                    act(people.addNote(storeId, note), () => setNote(''))
                  }
                />
              </>
            ) : null}
          </Card>
        </div>
        <div style={{ display: 'grid', gap: 16 }}>
          <Card title={t('ops.merchant.details')}>
            <p style={page.body}>
              {t('ops.merchant.shopId', { id: m.storeId })}
            </p>
            <p style={page.body}>
              {t('ops.merchant.ownerLine', {
                name: m.ownerName,
                last4: m.phoneLast4,
              })}
            </p>
            <p style={page.body}>{t(IDENTITY[m.identityStatus])}</p>
            <p style={page.muted}>
              {t('ops.merchant.where', {
                area: m.area,
                landmark: profile.landmark,
              })}
            </p>
            <p style={page.muted}>
              {t('ops.merchant.joined', {
                date: formatDate(m.joinedOn, language),
                plan: m.plan,
              })}
            </p>
            {profile.cases.length > 0 ? (
              <p style={page.muted}>
                {t('ops.merchant.caseIds', { ids: profile.cases.join(', ') })}
              </p>
            ) : null}
          </Card>
          {session.can('suspend_merchants') ? (
            <Card
              title={t(
                suspended ? 'ops.merchant.reinstate' : 'ops.merchant.suspend',
              )}
            >
              <Field
                label={t('ops.merchant.reason')}
                value={reason}
                onChange={setReason}
                hint={t('ops.ticket.noteHint')}
              />
              <Button
                label={t(
                  suspended ? 'ops.merchant.reinstate' : 'ops.merchant.suspend',
                )}
                kind={suspended ? 'secondary' : 'danger'}
                onPress={() =>
                  act(
                    people.setStatus(
                      storeId,
                      suspended ? 'active' : 'suspended',
                      reason,
                    ),
                    () => setReason(''),
                  )
                }
              />
            </Card>
          ) : null}
          {problem ? <p style={page.body}>{problem}</p> : null}
        </div>
      </div>
    </>
  );
}
