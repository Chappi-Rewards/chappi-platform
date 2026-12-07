import { useState } from 'react';
import {
  FOLLOW_UP_VISIT_DAYS,
  SHOP_ACTIVATION_BONUS_KOBO,
} from '../../../../packages/config/params.js';
import { formatNaira } from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Field,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Prospect } from '../field.js';
import type { Kit, Onboard, OnboardProblem, ShopType } from '../onboarding.js';
import { Body, Row, Screen } from '../ui.js';

const PROBLEM = {
  missing_details: 'field.onboard.missingDetails',
  invalid_phone: 'field.signIn.invalidPhone',
  phone_in_use: 'field.onboard.phoneInUse',
  photo_denied: 'field.onboard.photoDenied',
  photo_too_large: 'field.onboard.photoTooLarge',
  location_denied: 'field.onboard.locationDenied',
  needs_photo: 'field.onboard.needsPhoto',
  needs_location: 'field.onboard.needsLocation',
  needs_landmark: 'field.onboard.needsLandmark',
  kit_short: 'field.onboard.kitShort',
  owner_setup: 'field.onboard.finishOwner',
  location: 'field.onboard.finishLocation',
  kit: 'field.onboard.finishKit',
  test_sale: 'field.onboard.finishTestSale',
  error: 'state.error',
} as const satisfies Record<OnboardProblem, string>;

const TYPES: {
  value: ShopType;
  key:
    | 'field.onboard.provisions'
    | 'field.onboard.kiosk'
    | 'field.onboard.marketStall'
    | 'field.onboard.pharmacy';
}[] = [
  { value: 'provisions', key: 'field.onboard.provisions' },
  { value: 'kiosk', key: 'field.onboard.kiosk' },
  { value: 'market_stall', key: 'field.onboard.marketStall' },
  { value: 'pharmacy', key: 'field.onboard.pharmacy' },
];

function Problem({ problem }: { problem: OnboardProblem | null }) {
  const t = useT();
  return problem ? <Body>{t(PROBLEM[problem])}</Body> : null;
}

// Runs a step, showing its problem if it has one, and moves on when it has none.
function useStep(onDone: () => void) {
  const [problem, setProblem] = useState<OnboardProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (
    step: () => Promise<OnboardProblem | null>,
    next = true,
  ) => {
    setBusy(true);
    const result = await step();
    setBusy(false);
    setProblem(result);
    if (!result && next) onDone();
  };
  return { problem, busy, run };
}

export function OnboardDetails({
  onboard,
  prospect,
  onNext,
}: {
  onboard: Onboard;
  prospect: Prospect | null;
  onNext: () => void;
}) {
  const t = useT();
  const [shopName, setShopName] = useState(prospect?.shopName ?? '');
  const [ownerName, setOwnerName] = useState(prospect?.ownerName ?? '');
  const [ownerPhone, setOwnerPhone] = useState('');
  const [shopType, setShopType] = useState<ShopType | null>(null);
  const { problem, busy, run } = useStep(onNext);
  return (
    <Screen
      title={t('field.onboard.title')}
      footer={
        <Button
          label={t('field.onboard.next1')}
          onPress={() =>
            run(() =>
              onboard.start(
                { shopName, ownerName, ownerPhone, shopType },
                prospect?.id,
              ),
            )
          }
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body muted>{t('field.onboard.step', { step: 1 })}</Body>
      <Field
        label={t('field.onboard.shopName')}
        value={shopName}
        onChange={setShopName}
      />
      <Field
        label={t('field.onboard.ownerName')}
        value={ownerName}
        onChange={setOwnerName}
      />
      <Field
        label={t('field.onboard.ownerPhone')}
        value={ownerPhone}
        onChange={setOwnerPhone}
        keyboard="phone-pad"
      />
      <Body muted>{t('field.onboard.shopType')}</Body>
      {TYPES.map((x) => (
        <Row
          key={x.value}
          title={t(x.key)}
          selected={shopType === x.value}
          onPress={() => setShopType(x.value)}
        />
      ))}
      <Problem problem={problem} />
    </Screen>
  );
}

const IDENTITY = {
  waiting: 'field.onboard.waiting',
  checked: 'field.onboard.done',
  failed: 'field.onboard.failed',
} as const;

export function OwnerSetup({
  onboard,
  onNext,
}: {
  onboard: Onboard;
  onNext: () => void;
}) {
  const t = useT();
  const [, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const setup = onboard.onboarding!.ownerSetup;
  const check = async () => {
    setBusy(true);
    await onboard.refresh();
    setBusy(false);
    setTick((n) => n + 1);
  };
  return (
    <Screen
      title={t('field.onboard.title')}
      footer={
        onboard.ownerReady ? (
          <Button label={t('field.onboard.next2')} onPress={onNext} fullWidth />
        ) : (
          <Button
            label={t('field.onboard.checkAgain')}
            onPress={check}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
        )
      }
    >
      <Body muted>{t('field.onboard.step', { step: 2 })}</Body>
      <Body>
        {t('field.onboard.ownerBody', {
          phone: onboard.onboarding!.phoneLast4,
        })}
      </Body>
      <Row
        title={t('field.onboard.appInstalled')}
        note={t(
          setup.appInstalled ? 'field.onboard.done' : 'field.onboard.notYet',
        )}
      />
      <Row
        title={t('field.onboard.identity')}
        note={t(IDENTITY[setup.identity])}
      />
      <Row
        title={t('field.onboard.payout')}
        note={t(
          setup.payoutAccount ? 'field.onboard.done' : 'field.onboard.notYet',
        )}
      />
      {setup.identity === 'failed' ? (
        <Body>{t('field.onboard.identityFailed')}</Body>
      ) : null}
    </Screen>
  );
}

export function PhotoLocation({
  onboard,
  onNext,
}: {
  onboard: Onboard;
  onNext: () => void;
}) {
  const t = useT();
  const [landmark, setLandmark] = useState('');
  const { problem, busy, run } = useStep(onNext);
  const [, setTick] = useState(0);
  const act = async (step: () => Promise<OnboardProblem | null>) => {
    await run(step, false);
    setTick((n) => n + 1);
  };
  const p = onboard.position;
  return (
    <Screen
      title={t('field.onboard.title')}
      footer={
        <Button
          label={t('field.onboard.next3')}
          onPress={() => run(() => onboard.saveLocation(landmark))}
          status={busy ? 'loading' : 'ready'}
          fullWidth
        />
      }
    >
      <Body muted>{t('field.onboard.step', { step: 3 })}</Body>
      <Row
        title={t('field.onboard.photo')}
        detail={t(
          onboard.photoUrl
            ? 'field.onboard.photoTaken'
            : 'field.onboard.photoHint',
        )}
        note={t(
          onboard.photoUrl ? 'field.onboard.retake' : 'field.onboard.take',
        )}
        onPress={() => act(() => onboard.takePhoto())}
      />
      <Row
        title={t('field.onboard.location')}
        detail={
          p
            ? t('field.onboard.position', {
                lat: p.lat.toFixed(4),
                lng: p.lng.toFixed(4),
                metres: p.accuracyMetres,
              })
            : t('field.onboard.locationHint')
        }
        note={t(p ? 'field.onboard.again' : 'field.onboard.capture')}
        onPress={() => act(() => onboard.locate())}
      />
      <Field
        label={t('field.onboard.landmark')}
        value={landmark}
        onChange={setLandmark}
        hint={t('field.onboard.landmarkHint')}
      />
      <Problem problem={problem} />
    </Screen>
  );
}

// A yes-or-no kit item, or a count with one more on each tap and a reset.
function Count({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  const t = useT();
  return (
    <Row
      title={label}
      detail={t('field.onboard.tapToAdd')}
      note={String(value)}
      onPress={() => onChange(value + 1)}
    />
  );
}

export function KitAndTestSale({
  onboard,
  onFinished,
}: {
  onboard: Onboard;
  onFinished: () => void;
}) {
  const t = useT();
  const [kit, setKit] = useState<Kit>({
    qrStand: false,
    shelfStrips: 0,
    doorSticker: false,
    productsAdded: 0,
  });
  const [, setTick] = useState(0);
  const save = useStep(() => setTick((n) => n + 1));
  const finish = useStep(onFinished);
  const sale = onboard.onboarding!.testSale;
  const saved = onboard.onboarding!.kit !== null;
  return (
    <Screen
      title={t('field.onboard.title')}
      footer={
        saved ? (
          <Button
            label={t('field.onboard.finish')}
            onPress={() => finish.run(() => onboard.finish())}
            status={finish.busy ? 'loading' : 'ready'}
            fullWidth
          />
        ) : (
          <Button
            label={t('field.onboard.saveKit')}
            onPress={() => save.run(() => onboard.saveKit(kit))}
            status={save.busy ? 'loading' : 'ready'}
            fullWidth
          />
        )
      }
    >
      <Body muted>{t('field.onboard.step', { step: 4 })}</Body>
      <Row
        title={t('field.onboard.qrStand')}
        selected={kit.qrStand}
        onPress={() => setKit({ ...kit, qrStand: !kit.qrStand })}
      />
      <Row
        title={t('field.onboard.doorSticker')}
        selected={kit.doorSticker}
        onPress={() => setKit({ ...kit, doorSticker: !kit.doorSticker })}
      />
      <Count
        label={t('field.onboard.strips')}
        value={kit.shelfStrips}
        onChange={(n) => setKit({ ...kit, shelfStrips: n })}
      />
      <Count
        label={t('field.onboard.products')}
        value={kit.productsAdded}
        onChange={(n) => setKit({ ...kit, productsAdded: n })}
      />
      <Button
        label={t('field.onboard.resetCounts')}
        onPress={() => setKit({ ...kit, shelfStrips: 0, productsAdded: 0 })}
        kind="quiet"
      />
      <Body>{t('field.onboard.testSaleBody')}</Body>
      <Row
        title={t('field.onboard.testSale')}
        note={
          sale.status === 'received'
            ? t('field.onboard.received', {
                amount: formatNaira(sale.amountKobo ?? 0),
              })
            : t('field.onboard.waiting')
        }
      />
      <Body muted>
        {t('field.onboard.bonusNote', {
          bonus: formatNaira(SHOP_ACTIVATION_BONUS_KOBO),
        })}
      </Body>
      <Problem problem={save.problem ?? finish.problem} />
    </Screen>
  );
}

export function Onboarded({
  onboard,
  onNext,
}: {
  onboard: Onboard;
  onNext: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('field.onboard.live')}
      footer={
        <Button
          label={t('field.onboard.nextVisit')}
          onPress={onNext}
          fullWidth
        />
      }
    >
      <Body>
        {t('field.onboard.liveBody', {
          shop: onboard.onboarding!.shopName,
          first: FOLLOW_UP_VISIT_DAYS[0],
          second: FOLLOW_UP_VISIT_DAYS[1],
        })}
      </Body>
    </Screen>
  );
}
