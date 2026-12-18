import qrcode from 'qrcode-generator';
import { View } from 'react-native';
import { color } from '../../../packages/mobile-core/src/index.js';

// Draws a QR code from plain views, so no native drawing module is needed. Error correction
// M survives a scratched or dim phone screen at the till.
export function QrCode({
  value,
  size,
  label,
}: {
  value: string;
  size: number;
  label: string;
}) {
  const code = qrcode(0, 'M');
  code.addData(value);
  code.make();
  const count = code.getModuleCount();
  const quiet = 4;
  const cell = Math.floor(size / (count + quiet * 2));
  const rows = Array.from({ length: count }, (_, r) => r);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{
        padding: cell * quiet,
        backgroundColor: color.white,
        alignSelf: 'center',
      }}
    >
      {rows.map((r) => (
        <View key={r} style={{ flexDirection: 'row' }}>
          {rows.map((c) => (
            <View
              key={c}
              style={{
                width: cell,
                height: cell,
                backgroundColor: code.isDark(r, c) ? color.ink : color.white,
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
