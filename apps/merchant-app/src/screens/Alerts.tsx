import { useEffect, useState } from 'react';
import {
  formatDate,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  StateView,
  useLanguage,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Alert, Alerts } from '../alerts.js';
import { Row, Screen } from '../ui.js';

export type AlertTarget = 'orders' | 'restock' | 'offlineSales' | 'payouts';

export function AlertsScreen({
  alerts,
  onOpen,
}: {
  alerts: Alerts;
  onOpen: (target: AlertTarget) => void;
}) {
  const t = useT();
  const language = useLanguage();
  const [list, setList] = useState<Alert[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await alerts.list();
    setFailed(!found);
    setList(found);
  };
  useEffect(() => {
    void load();
  }, []);
  const row = (a: Alert, i: number) => {
    switch (a.kind) {
      case 'order':
        return (
          <Row
            key={i}
            title={t('merchant.alerts.order', { id: a.order.id })}
            detail={t('merchant.orders.items', {
              count: a.order.lines.reduce((sum, l) => sum + l.quantity, 0),
              amount: formatNaira(a.order.totalKobo),
            })}
            note={t('merchant.alerts.open')}
            onPress={() => onOpen('orders')}
          />
        );
      case 'delivery':
        return (
          <Row
            key={i}
            title={t('merchant.alerts.delivery', {
              supplier: a.restock.supplierName,
            })}
            detail={t('merchant.alerts.deliveryDetail')}
            note={t('merchant.delivery.confirm')}
            onPress={() => onOpen('restock')}
          />
        );
      case 'offline':
        return (
          <Row
            key={i}
            title={t('merchant.offline.count', { count: a.pending })}
            detail={t('merchant.offline.auto')}
            note={t('merchant.alerts.view')}
            onPress={() => onOpen('offlineSales')}
          />
        );
      case 'campaign':
        return (
          <Row
            key={i}
            title={t('merchant.alerts.campaign', {
              brand: a.campaign.brandName,
              name: a.campaign.name,
            })}
            detail={t('merchant.alerts.campaignDetail', {
              bonus: formatNaira(a.campaign.merchantBonusPerUnitKobo),
              from: formatDate(a.campaign.startsOn, language),
            })}
            note={t('merchant.alerts.join')}
            onPress={async () => {
              if (await alerts.join(a.campaign.campaignId)) await load();
            }}
          />
        );
      case 'payout':
        return (
          <Row
            key={i}
            title={t('merchant.alerts.payout', {
              amount: formatNaira(a.payout.netKobo),
            })}
            detail={
              a.payout.paidAt
                ? formatDate(a.payout.paidAt, language, 'dateTime')
                : undefined
            }
            note={t('merchant.alerts.view')}
            onPress={() => onOpen('payouts')}
          />
        );
    }
  };
  return (
    <Screen title={t('merchant.alerts.title')}>
      {!list ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : list.length === 0 ? (
        <StateView status="empty" />
      ) : (
        list.map(row)
      )}
    </Screen>
  );
}
