'use client';
import { useEffect, useState } from 'react';
import { formatDate } from '../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  Field,
  StateView,
  Table,
  useLanguage,
  useT,
  type Status,
} from '../../../packages/ui/src/index.js';
import type { Product, Submission } from './catalogue.js';
import { useConsole } from './console.js';
import { page } from './styles.js';

const fullName = (p: Product) => `${p.brand} ${p.name} ${p.size}`;

export function CatalogueQueue() {
  const t = useT();
  const language = useLanguage();
  const { catalogue } = useConsole();
  const [items, setItems] = useState<Submission[]>([]);
  const [state, setState] = useState<Status>('loading');
  const [chosen, setChosen] = useState<Submission | null>(null);
  const [matches, setMatches] = useState<Product[] | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const load = async () => {
    setState('loading');
    const found = await catalogue.waiting();
    if (!found) return setState('error');
    const waiting = found.filter((s) => s.decision === 'waiting');
    setItems(waiting);
    setState(waiting.length === 0 ? 'empty' : 'ready');
  };
  useEffect(() => {
    void load();
  }, []);
  const open = async (s: Submission) => {
    setChosen(s);
    setReason('');
    setMessage(null);
    setMatches(null);
    setMatches(await catalogue.matches(s));
  };
  const done = async (ok: boolean, text: string) => {
    setMessage(ok ? text : t('state.error'));
    if (ok) {
      setChosen(null);
      await load();
    }
  };
  return (
    <>
      <h1 style={page.title}>{t('ops.catalogue.title')}</h1>
      <p style={page.muted}>{t('ops.catalogue.body')}</p>
      {message ? <p style={page.body}>{message}</p> : null}
      <div style={page.columns}>
        <Card>
          <Table
            status={state}
            onRetry={load}
            rows={items}
            rowKey={(row) => row.product.id}
            onRowPress={open}
            columns={[
              {
                key: 'product',
                header: t('ops.catalogue.product'),
                render: (row) => fullName(row.product),
              },
              {
                key: 'category',
                header: t('ops.catalogue.category'),
                render: (row) => row.product.category,
              },
              {
                key: 'from',
                header: t('ops.catalogue.from'),
                render: (row) => row.storeName,
              },
              {
                key: 'at',
                header: t('ops.catalogue.sent'),
                render: (row) => formatDate(row.submittedAt, language),
              },
            ]}
          />
        </Card>
        {chosen ? (
          <Card title={fullName(chosen.product)}>
            <p style={page.muted}>
              {chosen.product.gtin
                ? t('ops.catalogue.barcode', { gtin: chosen.product.gtin })
                : t('ops.catalogue.noBarcode')}
            </p>
            <Button
              label={t('ops.catalogue.approve')}
              kind="secondary"
              onPress={async () =>
                done(
                  !!(await catalogue.approve(chosen.product.id)),
                  t('ops.catalogue.approved', {
                    product: fullName(chosen.product),
                  }),
                )
              }
            />
            <p style={page.body}>{t('ops.catalogue.sameAs')}</p>
            {!matches ? (
              <StateView status="loading" />
            ) : matches.length === 0 ? (
              <p style={page.muted}>{t('ops.catalogue.noMatch')}</p>
            ) : (
              matches.map((m) => (
                <Button
                  key={m.id}
                  kind="quiet"
                  label={t('ops.catalogue.mergeInto', { product: fullName(m) })}
                  onPress={async () =>
                    done(
                      !!(await catalogue.approve(chosen.product.id, m.id)),
                      t('ops.catalogue.merged', { product: fullName(m) }),
                    )
                  }
                />
              ))
            )}
            <Field
              label={t('ops.catalogue.reason')}
              value={reason}
              onChange={setReason}
              hint={t('ops.catalogue.reasonHint')}
            />
            <Button
              label={t('ops.catalogue.reject')}
              kind="danger"
              onPress={async () => {
                const result = await catalogue.reject(
                  chosen.product.id,
                  reason,
                );
                if (result === 'too_short')
                  return setMessage(t('ops.ticket.tooShort'));
                await done(!!result, t('ops.catalogue.rejected'));
              }}
            />
          </Card>
        ) : null}
      </div>
    </>
  );
}
