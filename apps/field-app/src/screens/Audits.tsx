import { useEffect, useState } from 'react';
import { formatDate } from '../../../../packages/i18n/src/format.mjs';
import { AUDIT_MAX_PHOTOS } from '../../../../packages/config/params.js';
import {
  Button,
  Field,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { AuditProblem, FieldAudit, FieldWork } from '../fieldwork.js';
import { Body, Row, Screen, Segments } from '../ui.js';

const KIND = {
  random: 'field.audits.random',
  display_check: 'field.audits.display',
  fraud_request: 'field.audits.fraud',
} as const satisfies Record<FieldAudit['kind'], string>;

export function AuditsScreen({
  work,
  onOpen,
}: {
  work: FieldWork;
  onOpen: (audit: FieldAudit) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [audits, setAudits] = useState<FieldAudit[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await work.audits();
    setFailed(!found);
    setAudits(found);
  };
  useEffect(() => {
    void load();
  }, []);
  const label = (a: FieldAudit) =>
    a.kind === 'display_check' && a.campaignName
      ? t('field.audits.displayOf', { campaign: a.campaignName })
      : t(KIND[a.kind]);
  return (
    <Screen title={t('field.audits.title')}>
      <Body muted>{t('field.audits.body')}</Body>
      {!audits ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : audits.length === 0 ? (
        <StateView status="empty" />
      ) : (
        audits.map((a) => (
          <Row
            key={a.id}
            title={t('field.audits.shop', { shop: a.shopName, area: a.area })}
            detail={t('field.audits.due', {
              kind: label(a),
              date: formatDate(a.dueOn, language),
            })}
            note={
              a.status === 'due'
                ? t('field.audits.start')
                : t('field.audits.doneMark')
            }
            onPress={a.status === 'due' ? () => onOpen(a) : undefined}
          />
        ))
      )}
    </Screen>
  );
}

const PROBLEM = {
  photo_denied: 'field.onboard.photoDenied',
  photo_too_large: 'field.onboard.photoTooLarge',
  answer_all: 'field.audit.answerAll',
  needs_photo: 'field.audit.needsPhoto',
  too_many_photos: 'field.audit.tooMany',
  error: 'state.error',
} as const satisfies Record<AuditProblem, string>;

type Answer = boolean | null;

function YesNo({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Answer;
  onChange: (v: boolean) => void;
}) {
  const t = useT();
  return (
    <>
      <Body>{label}</Body>
      <Segments
        options={[
          { value: 'yes', label: t('field.audit.yes') },
          { value: 'no', label: t('field.audit.no') },
        ]}
        value={value === null ? ('' as 'yes') : value ? 'yes' : 'no'}
        onChange={(v) => onChange(v === 'yes')}
      />
    </>
  );
}

export function AuditForm({
  work,
  audit,
  onSubmitted,
  onOffline,
}: {
  work: FieldWork;
  audit: FieldAudit;
  onSubmitted: (a: FieldAudit) => void;
  onOffline: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState<Answer>(null);
  const [realTraffic, setRealTraffic] = useState<Answer>(null);
  const [strips, setStrips] = useState<Answer>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<AuditProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const addPhoto = async () => {
    setBusy(true);
    const result = await work.addAuditPhoto(photos);
    setBusy(false);
    if (Array.isArray(result)) {
      setPhotos(result);
      setProblem(null);
    } else if (result) setProblem(result);
  };
  const submit = async () => {
    setBusy(true);
    const result = await work.submitAudit(
      audit,
      { open, realTraffic, stripsOnShelf: strips },
      photos,
      note,
    );
    setBusy(false);
    if (result === 'saved_offline') onOffline();
    else if (typeof result === 'string') setProblem(result);
    else onSubmitted(result);
  };
  return (
    <Screen
      title={t('field.audits.shop', { shop: audit.shopName, area: audit.area })}
      footer={
        <Button
          label={t('field.audit.submit')}
          onPress={submit}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body muted>{t(KIND[audit.kind])}</Body>
      <YesNo label={t('field.audit.open')} value={open} onChange={setOpen} />
      <YesNo
        label={t('field.audit.traffic')}
        value={realTraffic}
        onChange={setRealTraffic}
      />
      <YesNo
        label={t('field.audit.strips')}
        value={strips}
        onChange={setStrips}
      />
      <Row
        title={t('field.audit.photos', {
          count: photos.length,
          max: AUDIT_MAX_PHOTOS,
        })}
        note={t('field.onboard.take')}
        onPress={addPhoto}
      />
      <Field
        label={t('field.audit.note')}
        value={note}
        onChange={setNote}
        optional
      />
      {problem ? <Body>{t(PROBLEM[problem])}</Body> : null}
    </Screen>
  );
}

export function AuditDone({
  audit,
  onBack,
}: {
  audit: FieldAudit;
  onBack: () => void;
}) {
  const t = useT();
  const flagged = audit.result && !audit.result.realTraffic;
  return (
    <Screen
      title={t('field.audit.done')}
      footer={
        <Button label={t('field.audit.back')} onPress={onBack} fullWidth />
      }
    >
      <Body>
        {t(flagged ? 'field.audit.doneFlagged' : 'field.audit.doneBody')}
      </Body>
    </Screen>
  );
}
