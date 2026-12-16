import { StyleSheet, Text, View } from 'react-native';
import {
  Button,
  color,
  fontStyle,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import {
  CHECK_IN_DAILY_POINTS,
  POINT_EXPIRY_MONTHS,
} from '../../../../packages/config/params.js';
import type { CheckInState } from '../api.js';
import { streakFor } from '../checkin.js';
import { Body, Display, Panel, Screen, Segments } from '../ui.js';

// Blue while the streak builds; yellow once every day earns the streak rate.
export function CheckIn({
  state,
  busy,
  onCheckIn,
  onBack,
}: {
  state: CheckInState | null;
  busy: boolean;
  onCheckIn: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const streak = streakFor(state);
  const done = state?.checkedInToday ?? false;
  const yellow = streak.boosted;
  const ink = yellow ? color['blue-deep'] : color.white;
  return (
    <Screen
      title={t('shopper.checkIn.title')}
      onBack={onBack}
      footer={
        done ? null : (
          <Button
            label={t('shopper.checkIn.button', { count: streak.todayPoints })}
            onPress={onCheckIn}
            status={busy ? 'loading' : state ? 'ready' : 'empty'}
            fullWidth
          />
        )
      }
    >
      <View
        style={[
          styles.card,
          { backgroundColor: yellow ? color.yellow : color.blue },
        ]}
      >
        <Text style={[styles.kicker, { color: ink }]}>
          {yellow
            ? t('shopper.checkIn.inARow', { count: streak.days })
            : done
              ? t('shopper.checkIn.doneToday')
              : t('shopper.checkIn.notYet')}
        </Text>
        <Display size={34} tint={ink}>
          {t('shopper.checkIn.plus', { count: streak.todayPoints })}
        </Display>
        <Text
          style={[styles.line, { color: yellow ? color.ink : color.white }]}
        >
          {yellow
            ? t('shopper.checkIn.everyDay', { count: streak.boostPoints })
            : t('shopper.checkIn.dayOf', {
                day: streak.barDays,
                total: streak.target,
              })}
        </Text>
        <Segments
          filled={streak.barDays}
          total={streak.target}
          on={yellow ? color['blue-deep'] : color.yellow}
          off={yellow ? color['yellow-soft'] : '#4B7CF9'}
        />
      </View>
      {yellow ? (
        <Panel>
          <Body small muted>
            {t('shopper.checkIn.fromStreak')}
          </Body>
          <Display size={26}>
            {t('points.count', { count: streak.earned })}
          </Display>
        </Panel>
      ) : null}
      <Body>
        {yellow
          ? t('shopper.checkIn.keepGoing')
          : done
            ? t('shopper.checkIn.moreDays', {
                count: streak.daysToBoost,
                points: streak.boostPoints,
              })
            : t('shopper.checkIn.toGo', {
                count: streak.daysToBoost,
                points: streak.boostPoints,
              })}
      </Body>
      <Panel>
        <Body strong>{t('shopper.checkIn.howTitle')}</Body>
        <Body small>
          {t('shopper.checkIn.how1', { points: CHECK_IN_DAILY_POINTS })}
        </Body>
        <Body small>
          {t('shopper.checkIn.how2', {
            days: streak.target,
            points: streak.boostPoints,
          })}
        </Body>
        <Body small>{t('shopper.checkIn.how3')}</Body>
        <Body small muted>
          {t('shopper.points.expiry', { months: POINT_EXPIRY_MONTHS })}
        </Body>
      </Panel>
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: 20, gap: 10 },
  kicker: { ...fontStyle('text', 900), fontSize: 14 },
  line: { ...fontStyle('text', 400), fontSize: 14 },
});
