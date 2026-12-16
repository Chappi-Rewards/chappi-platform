import { Button, useT } from '../../../../packages/mobile-core/src/index.js';
import {
  formatCount,
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/index.mjs';
import { POINT_VALUE_KOBO } from '../../../../packages/config/params.js';
import { color } from '../../../../packages/mobile-core/src/index.js';
import type { LedgerEntry } from '../api.js';
import type { IconName } from '../icons.js';
import { Body, Display, Line, Panel, Row, Screen } from '../ui.js';

type T = ReturnType<typeof useT>;

const ICON: Record<string, IconName> = {
  check_in: 'flame',
  sale_rewards: 'star',
  campaign_reward: 'gift',
  redemption: 'bag',
  points_expiry: 'close',
};

// The ledger's kind in the shopper's language; the API's English text for anything newer.
function what(entry: LedgerEntry, storeName: string | undefined, t: T): string {
  switch (entry.kind) {
    case 'check_in':
      return t('shopper.checkIn.title');
    case 'sale_rewards':
      return storeName ?? t('shopper.history.purchase');
    case 'campaign_reward':
      return storeName
        ? t('shopper.history.offerAt', { shop: storeName })
        : t('shopper.history.offer');
    case 'redemption':
      return storeName
        ? t('shopper.history.paidAt', { shop: storeName })
        : t('shopper.history.paid');
    case 'points_expiry':
      return t('shopper.history.expired');
    default:
      return entry.description;
  }
}

function signed(points: number): string {
  return points > 0 ? `+${formatCount(points)}` : formatCount(points);
}

export function Points({
  balance,
  entries,
  stores,
  loading,
  onBack,
  onOpen,
}: {
  balance: number;
  entries: LedgerEntry[];
  stores: Record<string, string>;
  loading: boolean;
  onBack: () => void;
  onOpen: (entry: LedgerEntry) => void;
}) {
  const t = useT();
  return (
    <Screen title={t('shopper.points.title')} onBack={onBack}>
      <Panel tint>
        <Body small muted>
          {t('shopper.points.balance')}
        </Body>
        <Display size={30}>{t('points.count', { count: balance })}</Display>
        <Body small muted>
          {t('shopper.points.value', {
            amount: formatNaira(POINT_VALUE_KOBO),
          })}
        </Body>
      </Panel>
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : entries.length === 0 ? (
        <Body muted>{t('shopper.points.empty')}</Body>
      ) : (
        entries.map((entry) => (
          <Row
            key={entry.id}
            icon={ICON[entry.kind] ?? 'star'}
            iconGround={
              entry.kind === 'check_in' ? color['yellow-soft'] : undefined
            }
            title={what(
              entry,
              entry.storeId ? stores[entry.storeId] : undefined,
              t,
            )}
            detail={formatDate(entry.createdAt, 'en-NG', 'dateTime')}
            note={signed(entry.points)}
            onPress={() => onOpen(entry)}
          />
        ))
      )}
    </Screen>
  );
}

export function PointsDetail({
  entry,
  storeName,
  onWrong,
  onBack,
}: {
  entry: LedgerEntry;
  storeName: string | undefined;
  onWrong: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const earned = entry.points >= 0;
  return (
    <Screen
      title={
        earned
          ? t('shopper.points.earnedTitle', { count: entry.points })
          : t('shopper.points.usedTitle', { count: -entry.points })
      }
      onBack={onBack}
      footer={
        <Button
          label={t('shopper.points.wrong')}
          onPress={onWrong}
          kind="quiet"
          fullWidth
        />
      }
    >
      <Panel>
        <Line
          label={t('shopper.points.what')}
          value={what(entry, storeName, t)}
        />
        {storeName ? (
          <Line label={t('shopper.points.shop')} value={storeName} />
        ) : null}
        <Line
          label={t('shopper.points.when')}
          value={formatDate(entry.createdAt, 'en-NG', 'dateTime')}
        />
        <Line
          label={t('shopper.points.total')}
          value={signed(entry.points)}
          strong
          last
        />
      </Panel>
    </Screen>
  );
}
