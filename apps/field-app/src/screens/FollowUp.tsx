import { useEffect, useState } from 'react';
import {
  formatCount,
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type {
  FieldWork,
  FollowUp,
  FollowUpAction,
  FollowUpList,
} from '../fieldwork.js';
import { Body, Row, Screen, Segments } from '../ui.js';

type Lane = 'noSaleYet' | 'selling';

export function FollowUpsScreen({
  work,
  onOpen,
}: {
  work: FieldWork;
  onOpen: (storeId: string) => void;
}) {
  const t = useT();
  const [lane, setLane] = useState<Lane>('noSaleYet');
  const [list, setList] = useState<FollowUpList | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await work.followUps();
    setFailed(!found);
    setList(found);
  };
  useEffect(() => {
    void load();
  }, []);
  return (
    <Screen title={t('field.follow.title')}>
      <Body muted>{t('field.follow.body')}</Body>
      {!list ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <>
          <Segments
            options={[
              {
                value: 'noSaleYet',
                label: t('field.follow.noSale', {
                  count: list.noSaleYet.length,
                }),
              },
              {
                value: 'selling',
                label: t('field.follow.selling', {
                  count: list.selling.length,
                }),
              },
            ]}
            value={lane}
            onChange={setLane}
          />
          {list[lane].length === 0 ? (
            <StateView status="empty" />
          ) : (
            list[lane].map((f) => (
              <Row
                key={f.storeId}
                title={f.shopName}
                detail={
                  lane === 'noSaleYet'
                    ? t('field.follow.dayOpens', {
                        day: f.day,
                        opens: f.appOpens,
                      })
                    : t('field.follow.salesWeek', { count: f.salesThisWeek })
                }
                note={t('field.today.visit')}
                onPress={() => onOpen(f.storeId)}
              />
            ))
          )}
          <Card tone="tint">
            <Row
              title={t('field.bonus.earned')}
              note={formatNaira(list.bonusEarnedKobo)}
            />
            <Row
              title={t('field.bonus.pending')}
              note={formatNaira(list.bonusPendingKobo)}
            />
          </Card>
        </>
      )}
    </Screen>
  );
}

const ACTIONS: {
  value: FollowUpAction;
  key:
    | 'field.follow.showedSale'
    | 'field.follow.addedProducts'
    | 'field.follow.needsSupport';
}[] = [
  { value: 'showed_sale', key: 'field.follow.showedSale' },
  { value: 'added_products', key: 'field.follow.addedProducts' },
  { value: 'needs_support', key: 'field.follow.needsSupport' },
];

export function ShopFollowUp({
  work,
  storeId,
  onSaved,
  onOffline,
}: {
  work: FieldWork;
  storeId: string;
  onSaved: (f: FollowUp) => void;
  onOffline: () => void;
}) {
  const t = useT();
  const [shop, setShop] = useState<FollowUp | null>(null);
  const [actions, setActions] = useState<FollowUpAction[]>([]);
  const [problem, setProblem] = useState<'choose_action' | 'error' | null>(
    null,
  );
  useEffect(() => {
    void work.followUp(storeId).then(setShop);
  }, [storeId]);
  if (!shop) {
    return (
      <Screen>
        <StateView status="loading" />
      </Screen>
    );
  }
  const toggle = (a: FollowUpAction) =>
    setActions(
      actions.includes(a) ? actions.filter((x) => x !== a) : [...actions, a],
    );
  const save = async () => {
    const result = await work.recordVisit(shop, actions);
    if (result === 'saved_offline') onOffline();
    else if (result === 'choose_action' || !result)
      setProblem(result ?? 'error');
    else onSaved(result);
  };
  return (
    <Screen
      title={shop.shopName}
      footer={
        <Button label={t('field.follow.save')} onPress={save} fullWidth />
      }
    >
      <Row
        title={t('field.follow.onboarded')}
        note={t('field.follow.daysAgo', { count: shop.day })}
      />
      <Row
        title={t('field.follow.appOpened')}
        note={t('field.follow.times', { count: shop.appOpens })}
      />
      <Row
        title={t('field.follow.verifiedSales')}
        note={
          shop.verifiedSales > 0
            ? formatCount(shop.verifiedSales)
            : t('field.follow.noneYet')
        }
      />
      <Row
        title={t('field.follow.products')}
        note={formatCount(shop.productsAdded)}
      />
      <Body>{t('field.follow.whatHappened')}</Body>
      {ACTIONS.map((a) => (
        <Row
          key={a.value}
          title={t(a.key)}
          selected={actions.includes(a.value)}
          onPress={() => toggle(a.value)}
        />
      ))}
      {problem ? (
        <Body>
          {t(
            problem === 'choose_action'
              ? 'field.follow.chooseAction'
              : 'state.error',
          )}
        </Body>
      ) : null}
    </Screen>
  );
}

export function FollowUpSaved({
  followUp,
  onBack,
}: {
  followUp: FollowUp;
  onBack: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  return (
    <Screen
      title={t('field.follow.saved')}
      footer={
        <Button label={t('field.follow.back')} onPress={onBack} fullWidth />
      }
    >
      <Body>
        {followUp.nextVisitOn
          ? t('field.follow.savedNext', {
              shop: followUp.shopName,
              date: formatDate(followUp.nextVisitOn, language),
            })
          : t('field.follow.savedLast', { shop: followUp.shopName })}
      </Body>
    </Screen>
  );
}
