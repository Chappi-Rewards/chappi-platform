import { useT } from '../../../../packages/mobile-core/src/index.js';
import { formatDate } from '../../../../packages/i18n/src/index.mjs';
import type { AppNotification } from '../api.js';
import { Body, Row, Screen } from '../ui.js';

export function Notices({
  items,
  loading,
  onBack,
  onOpen,
}: {
  items: AppNotification[];
  loading: boolean;
  onBack: () => void;
  onOpen: (item: AppNotification) => void;
}) {
  const t = useT();
  return (
    <Screen title={t('shopper.notices.title')} onBack={onBack}>
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : items.length === 0 ? (
        <Body muted>{t('shopper.notices.empty')}</Body>
      ) : (
        items.map((item) => (
          <Row
            key={item.id}
            icon="star"
            title={item.title}
            detail={`${item.message} ${formatDate(item.createdAt, 'en-NG', 'dateTime')}`}
            note={item.read ? undefined : t('shopper.notices.new')}
            onPress={() => onOpen(item)}
          />
        ))
      )}
    </Screen>
  );
}
