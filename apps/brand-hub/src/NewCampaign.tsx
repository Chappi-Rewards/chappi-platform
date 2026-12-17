'use client';
import type { MessageKey } from '../../../packages/i18n/src/index.mjs';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatNaira } from '../../../packages/i18n/src/format.mjs';
import { Button, Field, StateView, useT } from '../../../packages/ui/src/index.js';
import { EMPTY_DRAFT, forecast, lagosToday, STEPS, stepProblem, toNewCampaign, type City, type Claim, type Draft, type Step } from './campaigns.js';
import { useHub } from './hub.js';
import { hub } from './styles.js';

const CITIES: City[] = ['abuja', 'kaduna', 'kano'];
const CREATE_ERRORS: Record<string, string> = {
  unclaimed_product: 'brand.new.unclaimed',
  rewards_too_low: 'brand.new.rewardTooLow',
  rewards_share_too_low: 'brand.new.shareTooLow',
  invalid_dates: 'brand.new.startLater',
  invalid_certificate: 'brand.new.certificateNeeded',
};

// The campaign builder: products the brand has claimed, where and when, the reward with its
// forecast, then the name and FCCPC certificate.
export function NewCampaign() {
  const t = useT();
  const router = useRouter();
  const { desk } = useHub();
  const [step, setStep] = useState<Step>('products');
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [claims, setClaims] = useState<Claim[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One id for this builder, so a submit sent twice makes one campaign.
  const [clientId] = useState(() => `brand-hub-${crypto.randomUUID()}`);
  useEffect(() => {
    void (async () => {
      const wallet = await desk.wallet();
      setClaims(wallet ? ((await desk.claims(wallet.brandId)) ?? []).filter((c) => c.status === 'approved') : []);
    })();
  }, []);
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const index = STEPS.indexOf(step);
  const f = forecast(draft);
  const next = async () => {
    const wrong = stepProblem(step, draft, lagosToday());
    setProblem(wrong ? t(wrong as MessageKey) : null);
    if (wrong) return;
    if (step !== 'review') return setStep(STEPS[index + 1]);
    setBusy(true);
    const made = await desk.create(toNewCampaign(draft, clientId));
    if (!made.ok) {
      setBusy(false);
      return setProblem(t((CREATE_ERRORS[made.error] ?? 'state.error') as MessageKey));
    }
    const certified = await desk.certify(made.value.id, draft.certificate.trim());
    setBusy(false);
    if (!certified.ok) return setProblem(t((CREATE_ERRORS[certified.error] ?? 'state.error') as MessageKey));
    router.push(`/campaign/?id=${made.value.id}`);
  };
  return (
    <>
      <h1 style={hub.h1}>{t('brand.campaigns.new')}</h1>
      <div style={hub.steps}>
        {STEPS.map((s, i) => (
          <span key={s} style={hub.step(s === step, i < index)}>
            {t(`brand.new.step.${s}` as MessageKey)}
          </span>
        ))}
      </div>
      <section style={{ ...hub.card, maxWidth: 720 }}>
        {step === 'products' ? (
          <>
            <h2 style={hub.h2}>{t('brand.new.which')}</h2>
            {!claims ? <StateView status="loading" /> : null}
            {claims && !claims.length ? <p style={hub.body}>{t('brand.new.noClaims')}</p> : null}
            {claims?.map((c) => {
              const on = draft.productIds.includes(c.productId);
              return (
                <button
                  key={c.productId}
                  type="button"
                  style={hub.choice(on)}
                  onClick={() => set({ productIds: on ? draft.productIds.filter((id) => id !== c.productId) : [...draft.productIds, c.productId] })}
                >
                  <span>
                    <strong>{`${c.product.name} ${c.product.size}`}</strong>
                    <br />
                    <span style={hub.muted}>{c.product.gtin ?? c.product.brand}</span>
                  </span>
                  <span>{on ? t('brand.new.chosen') : ''}</span>
                </button>
              );
            })}
          </>
        ) : null}
        {step === 'where' ? (
          <>
            <h2 style={hub.h2}>{t('brand.new.where')}</h2>
            {CITIES.map((city) => {
              const on = draft.cities.includes(city);
              return (
                <button key={city} type="button" style={hub.choice(on)} onClick={() => set({ cities: on ? draft.cities.filter((c) => c !== city) : [...draft.cities, city] })}>
                  <strong>{t(`brand.city.${city}` as MessageKey)}</strong>
                  <span>{on ? t('brand.new.chosen') : ''}</span>
                </button>
              );
            })}
            <div style={hub.wrap}>
              <label style={hub.label}>
                {t('brand.new.start')}
                <br />
                <input type="date" style={hub.input} value={draft.startsOn} min={lagosToday()} onChange={(e) => set({ startsOn: e.target.value })} />
              </label>
              <label style={hub.label}>
                {t('brand.new.end')}
                <br />
                <input type="date" style={hub.input} value={draft.endsOn} min={draft.startsOn || lagosToday()} onChange={(e) => set({ endsOn: e.target.value })} />
              </label>
            </div>
          </>
        ) : null}
        {step === 'reward' ? (
          <>
            <h2 style={hub.h2}>{t('brand.new.reward')}</h2>
            <Field label={t('brand.new.shopperReward')} value={draft.shopperRewardNaira} onChange={(v) => set({ shopperRewardNaira: v })} inputMode="numeric" hint={t('brand.new.shopperRewardHint')} />
            <Field label={t('brand.new.shopBonus')} value={draft.shopBonusNaira} onChange={(v) => set({ shopBonusNaira: v })} inputMode="numeric" />
            <Field label={t('brand.new.budget')} value={draft.budgetNaira} onChange={(v) => set({ budgetNaira: v })} inputMode="numeric" />
            <Line label={t('brand.new.rewardsTotal')} value={formatNaira(f.rewardsKobo)} />
            <Line label={t('brand.new.feesTotal')} value={formatNaira(f.feesKobo)} />
            <Line label={t('brand.new.expected')} value={t('brand.new.about', { count: f.expectedBuyerDays })} />
            <Line label={t('brand.new.perBuyerDay')} value={formatNaira(f.rewardPerBuyerDayKobo)} />
            <Line label={t('brand.new.setupFee')} value={formatNaira(f.setupFeeKobo)} />
          </>
        ) : null}
        {step === 'review' ? (
          <>
            <h2 style={hub.h2}>{t('brand.new.review')}</h2>
            <Field label={t('brand.new.name')} value={draft.name} onChange={(v) => set({ name: v })} />
            <Field label={t('brand.new.certificate')} value={draft.certificate} onChange={(v) => set({ certificate: v })} hint={t('brand.new.certificateHint')} />
            <Line label={t('brand.new.products')} value={String(draft.productIds.length)} />
            <Line label={t('brand.new.areaDates')} value={t('brand.new.areaDatesValue', { cities: draft.cities.map((c) => t(`brand.city.${c}` as MessageKey)).join(', '), from: draft.startsOn, to: draft.endsOn })} />
            <Line label={t('brand.new.budget')} value={formatNaira(toNewCampaign(draft, clientId).budgetKobo)} />
            <p style={hub.muted}>{t('brand.new.launchNote')}</p>
          </>
        ) : null}
        {problem ? <p style={hub.error}>{problem}</p> : null}
        <div style={hub.row}>
          <Button label={t('brand.back')} kind="secondary" onPress={() => (index ? setStep(STEPS[index - 1]) : router.push('/campaigns/'))} />
          <Button label={t(step === 'review' ? 'brand.new.submit' : 'brand.continue')} onPress={next} status={busy ? 'loading' : 'ready'} />
        </div>
      </section>
    </>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div style={hub.row}>
      <p style={hub.body}>{label}</p>
      <p style={{ ...hub.body, fontWeight: 900 }}>{value}</p>
    </div>
  );
}
