import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  Button,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatDate } from '../../../../packages/i18n/src/index.mjs';
import type { BrandOffer } from '../api.js';
import { Icon } from '../icons.js';
import { daysLeft } from '../offers.js';
import { Body, Display, Line, Panel, Row, Screen } from '../ui.js';

type T = ReturnType<typeof useT>;
function earnLine(offer: BrandOffer, t: T): string {
  return t('shopper.offers.line', {
    count: offer.pointsPerUnit,
    days: daysLeft(offer.endsOn),
  });
}

// A yellow card for the first offer, as on the home screen and the Offers tab.
export function OfferCard({
  offer,
  onPress,
}: {
  offer: BrandOffer;
  onPress: () => void;
}) {
  const t = useT();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.hero}>
      <Text style={styles.brand}>{offer.brandName}</Text>
      <Display size={22} tint={color['blue-deep']}>
        {t('shopper.offers.headline', {
          count: offer.pointsPerUnit,
          product: offer.productName,
        })}
      </Display>
      <Text style={styles.until}>
        {t('shopper.offers.until', {
          date: formatDate(`${offer.endsOn}T12:00:00+01:00`, 'en-NG', 'date'),
        })}
      </Text>
    </Pressable>
  );
}

export function Offers({
  offers,
  loading,
  onOpen,
}: {
  offers: BrandOffer[];
  loading: boolean;
  onOpen: (offer: BrandOffer) => void;
}) {
  const t = useT();
  const [first, ...rest] = offers;
  return (
    <Screen title={t('shopper.offers.title')}>
      {loading ? (
        <Body muted>{t('state.loading')}</Body>
      ) : !first ? (
        <Body muted>{t('shopper.offers.none')}</Body>
      ) : (
        <>
          <OfferCard offer={first} onPress={() => onOpen(first)} />
          <View>
            {rest.map((offer) => (
              <Row
                key={offer.campaignId}
                icon="gift"
                title={offer.productName}
                detail={earnLine(offer, t)}
                note={t('shopper.offers.view')}
                onPress={() => onOpen(offer)}
              />
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

export function OfferDetail({
  offer,
  shopNames,
  onShops,
  onBack,
}: {
  offer: BrandOffer;
  shopNames: string[];
  onShops: () => void;
  onBack: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={offer.productName}
      onBack={onBack}
      footer={
        <Button label={t('shopper.offers.find')} onPress={onShops} fullWidth />
      }
    >
      <View style={styles.picture}>
        <Icon name="gift" size={56} tint={color.jollof} />
      </View>
      <Panel>
        <Line
          label={t('shopper.offers.earn')}
          value={t('shopper.offers.perUnit', { count: offer.pointsPerUnit })}
        />
        <Line label={t('shopper.offers.brand')} value={offer.brandName} />
        <Line
          label={t('shopper.offers.ends')}
          value={formatDate(`${offer.endsOn}T12:00:00+01:00`, 'en-NG', 'date')}
        />
        <Line
          label={t('shopper.offers.where')}
          value={
            shopNames.length
              ? shopNames.join(', ')
              : t('shopper.offers.shops', { count: offer.storeIds.length })
          }
          last
        />
      </Panel>
      <Body small muted>
        {t('shopper.offers.how')}
      </Body>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: {
    backgroundColor: color.yellow,
    borderRadius: 20,
    padding: 18,
    gap: space[2],
  },
  brand: {
    alignSelf: 'flex-start',
    backgroundColor: color.zobo,
    color: color.ink,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
    ...fontStyle('text', 900),
    fontSize: 12,
  },
  until: { ...fontStyle('text', 400), fontSize: 14, color: color.ink },
  picture: {
    height: 180,
    borderRadius: 16,
    backgroundColor: color.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
