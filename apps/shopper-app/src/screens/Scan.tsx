import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  Button,
  Field,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatNaira } from '../../../../packages/i18n/src/index.mjs';
import { displayPhone } from '../phone.js';
import { POINT_VALUE_KOBO } from '../../../../packages/config/params.js';
import {
  Body,
  Display,
  Done,
  IconButton,
  Notice,
  Panel,
  Screen,
} from '../ui.js';

// The shopper scans the single-use QR the cashier shows for a sale (DECISIONS.md, Till).
export function Scan({
  busy,
  problem,
  onScanned,
  onRetry,
  onClose,
  onPhone,
}: {
  busy: boolean;
  problem: string | null;
  onScanned: (payload: string) => void;
  onRetry: () => void;
  onClose: () => void;
  onPhone: () => void;
}) {
  const t = useT();
  const [permission, requestPermission] = useCameraPermissions();
  // One scan per visit: the camera keeps reporting the same code while it is in view.
  const seen = useRef(false);
  const allowed = permission?.granted ?? false;
  return (
    <View style={styles.dark}>
      <View style={styles.head}>
        <IconButton
          icon="close"
          label={t('action.close')}
          onPress={onClose}
          dark
        />
        <Text style={styles.title}>{t('shopper.scan.title')}</Text>
        <View style={styles.spacer} />
      </View>
      <View style={styles.middle}>
        <View style={styles.frame}>
          {allowed ? (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={
                busy
                  ? undefined
                  : ({ data }) => {
                      if (seen.current) return;
                      seen.current = true;
                      onScanned(data);
                    }
              }
            />
          ) : null}
        </View>
        <Text style={styles.hint}>
          {busy ? t('state.loading') : t('shopper.scan.hint')}
        </Text>
        {problem ? (
          <Panel>
            <Body small>{problem}</Body>
            <Button
              label={t('shopper.scan.again')}
              onPress={() => {
                seen.current = false;
                onRetry();
              }}
              kind="quiet"
              fullWidth
            />
          </Panel>
        ) : null}
      </View>
      {allowed ? null : (
        <Button
          label={t('shopper.scan.allow')}
          onPress={() => void requestPermission()}
          fullWidth
        />
      )}
      <Pressable
        accessibilityRole="button"
        onPress={onPhone}
        style={styles.phone}
      >
        <Text style={styles.phoneText}>{t('shopper.scan.phone')}</Text>
      </Pressable>
    </View>
  );
}

// No camera, or no app at the till: the shop sends a code to the shopper's phone instead.
export function GiveNumber({
  phone,
  onDone,
}: {
  phone: string;
  onDone: () => void;
}) {
  const t = useT();
  return (
    <Screen
      title={t('shopper.number.title')}
      onBack={onDone}
      footer={<Button label={t('action.done')} onPress={onDone} fullWidth />}
    >
      <Body muted>{t('shopper.number.body')}</Body>
      <View style={styles.number}>
        <Display size={30}>{displayPhone(phone)}</Display>
      </View>
    </Screen>
  );
}

export function ScanDone({
  storeName,
  totalKobo,
  points,
  onHome,
}: {
  storeName: string;
  totalKobo: number;
  points: number;
  onHome: () => void;
}) {
  const t = useT();
  return (
    <Screen
      footer={
        <Button label={t('shopper.backHome')} onPress={onHome} fullWidth />
      }
    >
      <Done
        title={t('shopper.scan.doneTitle')}
        body={t(
          storeName ? 'shopper.scan.doneBody' : 'shopper.scan.doneBodyNoShop',
          {
            amount: formatNaira(totalKobo),
            shop: storeName,
            count: points,
          },
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  dark: { flex: 1, backgroundColor: color.ink, padding: 20, gap: space[4] },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { ...fontStyle('text', 900), fontSize: 15, color: color.white },
  spacer: { width: 44 },
  middle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
  },
  frame: {
    width: 240,
    height: 240,
    borderWidth: 3,
    borderColor: color.yellow,
    borderRadius: 20,
    overflow: 'hidden',
  },
  hint: {
    ...fontStyle('text', 400),
    fontSize: 14,
    lineHeight: 21,
    color: color.white,
    textAlign: 'center',
  },
  phone: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: color.muted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  phoneText: { ...fontStyle('text', 900), fontSize: 16, color: color.white },
  number: {
    alignItems: 'center',
    paddingVertical: space[6],
  },
});

// After the scan: earn points on the sale, or pay it from points with the PIN (designs SApprove,
// SPayConfirm). The sale's amount shows once it is claimed.
export function SaleChoice({
  points,
  pinSet,
  busy,
  problem,
  onEarn,
  onPay,
  onSetPin,
  onCancel,
}: {
  points: number;
  pinSet: boolean;
  busy: boolean;
  problem: string | null;
  onEarn: () => void;
  onPay: (pin: string) => void;
  onSetPin: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [pin, setPin] = useState('');
  return (
    <Screen
      title={t('shopper.pay.title')}
      onBack={onCancel}
      footer={
        <>
          <Button
            label={t('shopper.pay.earn')}
            onPress={onEarn}
            status={busy ? 'loading' : 'ready'}
            fullWidth
          />
          <Button
            label={t('shopper.pay.decline')}
            onPress={onCancel}
            kind="quiet"
            fullWidth
          />
        </>
      }
    >
      <Panel>
        <Body small muted center>
          {t('shopper.pay.found')}
        </Body>
        <Display size={30}>{t('points.count', { count: points })}</Display>
        <Body small muted center>
          {t('shopper.pay.available')}
        </Body>
      </Panel>
      <Body small muted>
        {t('shopper.pay.onlyAtShop')}
      </Body>
      <Panel tint>
        <Body strong>{t('shopper.pay.withPoints')}</Body>
        <Body small muted>
          {t('shopper.pay.withPointsBody')}
        </Body>
        {pinSet ? (
          <>
            <Field
              label={t('shopper.pin.enter')}
              value={pin}
              onChange={setPin}
              keyboard="number-pad"
              secure
            />
            <Button
              label={t('shopper.pay.approve')}
              onPress={() => onPay(pin)}
              kind="secondary"
              status={
                busy ? 'loading' : /^\d{4}$/.test(pin) ? 'ready' : 'empty'
              }
              fullWidth
            />
          </>
        ) : (
          <Button
            label={t('shopper.pin.setFirst')}
            onPress={onSetPin}
            kind="secondary"
            fullWidth
          />
        )}
      </Panel>
      {problem ? <Notice>{problem}</Notice> : null}
    </Screen>
  );
}

export function PaidWithPoints({
  storeName,
  pointsRedeemed,
  amountDueKobo,
  balance,
  onHome,
}: {
  storeName: string;
  pointsRedeemed: number;
  amountDueKobo: number;
  balance: number;
  onHome: () => void;
}) {
  const t = useT();
  return (
    <Screen
      footer={
        <Button label={t('shopper.backHome')} onPress={onHome} fullWidth />
      }
    >
      <Done
        title={t('shopper.pay.doneTitle')}
        body={`${t('shopper.pay.doneBody', {
          amount: formatNaira(pointsRedeemed * POINT_VALUE_KOBO),
          shop: storeName,
          count: balance,
        })}${amountDueKobo > 0 ? ` ${t('shopper.pay.due', { amount: formatNaira(amountDueKobo) })}` : ''}`}
      />
    </Screen>
  );
}
