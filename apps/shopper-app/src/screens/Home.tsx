import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import {
  Button,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  formatCount,
  formatNaira,
} from '../../../../packages/i18n/src/index.mjs';
import type { Account, CheckInState } from '../api.js';
import { streakFor } from '../checkin.js';
import { Icon, type IconName } from '../icons.js';
import {
  Body,
  Display,
  GROUND,
  IconButton,
  IconTile,
  Logo,
  Panel,
  Segments,
  TextLink,
} from '../ui.js';

export interface HomeAction {
  icon: IconName;
  label: string;
  onPress: () => void;
}

export function Home({
  account,
  checkIn,
  checkingIn,
  unread,
  onCheckIn,
  onRules,
  onPoints,
  onNotices,
  actions,
  banner,
  after,
}: {
  account: Account;
  checkIn: CheckInState | null;
  checkingIn: boolean;
  unread: number;
  onCheckIn: () => void;
  onRules: () => void;
  onPoints: () => void;
  onNotices: () => void;
  actions: HomeAction[];
  banner?: React.ReactNode;
  // Cards under the shortcuts: the shopping list now, offers later.
  after?: React.ReactNode;
}) {
  const t = useT();
  const streak = streakFor(checkIn);
  const first = account.name.split(' ')[0];
  return (
    <ScrollView
      style={{ backgroundColor: GROUND }}
      contentContainerStyle={styles.body}
    >
      <View style={styles.top}>
        <Logo />
        <IconButton
          icon="bell"
          label={
            unread
              ? t('shopper.home.unread', { count: unread })
              : t('shopper.notices.title')
          }
          onPress={onNotices}
          dot={unread > 0}
        />
      </View>
      {banner}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('shopper.home.pointsLabel', {
          points: formatCount(account.points),
        })}
        onPress={onPoints}
        style={styles.points}
      >
        <Swirl />
        <Text style={styles.hello}>
          {first
            ? t('shopper.home.hello', { name: first })
            : t('shopper.brand')}
        </Text>
        <Display tint={color.white}>
          {t('points.count', { count: account.points })}
        </Display>
        <View style={styles.pointsFoot}>
          <Text style={styles.worth}>
            {t('shopper.home.worth', {
              amount: formatNaira(account.points * 100),
            })}
          </Text>
          <Text style={styles.history}>{t('shopper.home.history')}</Text>
        </View>
      </Pressable>
      <Panel>
        <View style={styles.checkHead}>
          <View style={styles.checkTitle}>
            <IconTile
              icon="flame"
              ground={color['yellow-soft']}
              tint={color['blue-deep']}
            />
            <View>
              <Body strong>{t('shopper.checkIn.title')}</Body>
              <Body small muted>
                {streak.boosted
                  ? t('shopper.checkIn.boostedLine', { count: streak.days })
                  : t('shopper.checkIn.dayLine', {
                      day: streak.barDays,
                      total: streak.target,
                    })}
              </Body>
            </View>
          </View>
          <TextLink label={t('shopper.checkIn.rules')} onPress={onRules} />
        </View>
        <Segments
          filled={streak.barDays}
          total={streak.target}
          on={color.yellow}
          off={color.line}
        />
        {checkIn?.checkedInToday ? (
          <Body small muted center>
            {t('shopper.checkIn.comeBack')}
          </Body>
        ) : (
          <>
            <Button
              label={t('shopper.checkIn.button', {
                count: streak.todayPoints,
              })}
              onPress={onCheckIn}
              status={checkingIn ? 'loading' : checkIn ? 'ready' : 'empty'}
              fullWidth
            />
            <Body small muted center>
              {streak.boosted
                ? t('shopper.checkIn.keepGoing')
                : t('shopper.checkIn.toGo', {
                    count: streak.daysToBoost,
                    points: streak.boostPoints,
                  })}
            </Body>
          </>
        )}
      </Panel>
      {actions.length ? (
        <View style={styles.actions}>
          {actions.map((a, i) => (
            <Pressable
              key={a.label}
              accessibilityRole="button"
              onPress={a.onPress}
              style={[styles.action, i === 0 && styles.actionFirst]}
            >
              <Icon name={a.icon} tint={color['blue-deep']} />
              <Text style={styles.actionLabel}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {after}
    </ScrollView>
  );
}

// The swirl from the Chappi mark, in the corner of the points card.
function Swirl() {
  return (
    <Svg viewBox="0 0 200 200" style={styles.swirl} accessibilityElementsHidden>
      <G fill="none" strokeLinecap="round">
        <Path
          d="M100 100 C 100 60, 150 45, 180 65"
          stroke={color.yellow}
          strokeWidth={16}
        />
        <Path
          d="M100 100 C 140 104, 160 150, 138 180"
          stroke={color['yellow-soft']}
          strokeWidth={12}
        />
        <Path
          d="M100 100 C 96 140, 50 158, 24 138"
          stroke={color.yellow}
          strokeWidth={16}
        />
      </G>
    </Svg>
  );
}

const styles = StyleSheet.create({
  body: { padding: 20, gap: space[4] },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  points: {
    backgroundColor: color.blue,
    borderRadius: 20,
    paddingVertical: 16,
    paddingHorizontal: 18,
    gap: 6,
    overflow: 'hidden',
  },
  swirl: {
    position: 'absolute',
    right: -40,
    top: -40,
    width: 170,
    height: 170,
  },
  hello: { ...fontStyle('text', 700), fontSize: 14, color: color.white },
  pointsFoot: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space[3],
  },
  worth: {
    ...fontStyle('text', 400),
    fontSize: 14,
    color: color.white,
    flexShrink: 1,
  },
  history: {
    ...fontStyle('text', 900),
    fontSize: 14,
    color: color.white,
    textDecorationLine: 'underline',
  },
  checkHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  checkTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    flexShrink: 1,
  },
  actions: { flexDirection: 'row', gap: 10 },
  action: {
    flex: 1,
    minHeight: 84,
    borderRadius: 14,
    backgroundColor: color['blue-tint'],
    padding: space[3],
    justifyContent: 'space-between',
    gap: space[2],
  },
  actionFirst: { backgroundColor: color.yellow },
  actionLabel: {
    ...fontStyle('text', 900),
    fontSize: 14,
    color: color['blue-deep'],
  },
});
