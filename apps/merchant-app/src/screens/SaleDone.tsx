import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import type { Sale } from '../till.js';
import { Body, Screen } from '../ui.js';
import { METHOD_KEY } from './Till.js';

export function SaleDone({
  sale,
  onNewSale,
}: {
  sale: Sale;
  onNewSale: () => void;
}) {
  const t = useT();
  const verified = sale.status === 'verified';
  return (
    <Screen
      title={t('merchant.done.title')}
      footer={
        <Button
          label={t('merchant.done.newSale')}
          onPress={onNewSale}
          fullWidth
        />
      }
    >
      <Card tone="tint">
        <Body>
          {sale.paymentMethod
            ? t('merchant.done.paid', {
                amount: formatNaira(sale.totalKobo),
                method: t(METHOD_KEY[sale.paymentMethod]),
              })
            : formatNaira(sale.totalKobo)}
        </Body>
        <Body muted>
          {verified
            ? t('merchant.done.points', {
                points: formatCount(sale.pointsEarned + sale.brandPointsEarned),
              })
            : t('merchant.done.noPoints')}
        </Body>
      </Card>
    </Screen>
  );
}
