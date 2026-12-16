import { useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  Button,
  color,
  fontStyle,
  space,
  useT,
} from '../../../../packages/mobile-core/src/index.js';
import { formatNaira } from '../../../../packages/i18n/src/index.mjs';
import { displayPhone } from '../phone.js';
import { Body, Display, Done, IconButton, Panel, Screen } from '../ui.js';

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
