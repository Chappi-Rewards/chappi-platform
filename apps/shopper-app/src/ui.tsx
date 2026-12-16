import type { ReactNode } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  color,
  fontStyle,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import { Icon, type IconName } from './icons.js';
import logo from '../assets/chappi-logo.png';

// The shopper design's building blocks (the "Chappi pilot interfaces" design, shopper page).
// Screens sit on white with 20-point margins; the home screen sits on a light blue ground.
export const GROUND = '#F6F8FF';
const ROW_LINE = color['blue-tint'];

export function Logo({ width = 96 }: { width?: number }) {
  const t = useT();
  return (
    <Image
      source={logo}
      accessibilityLabel={t('shopper.brand')}
      resizeMode="contain"
      style={{ width, height: width / 4 }}
    />
  );
}

// A square bordered button holding an icon: Back, Close and the bell.
export function IconButton({
  icon,
  label,
  onPress,
  dark = false,
  dot = false,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  dark?: boolean;
  dot?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.iconButton, dark && styles.iconButtonDark]}
    >
      <Icon name={icon} tint={dark ? color.white : color.ink} />
      {dot ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

// The frame of every inner screen: Back and the title, a scrolling body, and buttons pinned
// to the bottom.
export function Screen({
  title,
  onBack,
  children,
  footer,
  ground = color.white,
  right,
}: {
  title?: string;
  onBack?: () => void;
  children: ReactNode;
  footer?: ReactNode;
  ground?: string;
  right?: ReactNode;
}) {
  const t = useT();
  return (
    <View style={[styles.screen, { backgroundColor: ground }]}>
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
      >
        {title || onBack ? (
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              {onBack ? (
                <IconButton
                  icon="back"
                  label={t('action.back')}
                  onPress={onBack}
                />
              ) : null}
              {title ? (
                <Text accessibilityRole="header" style={styles.title}>
                  {title}
                </Text>
              ) : null}
            </View>
            {right}
          </View>
        ) : null}
        {children}
      </ScrollView>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  );
}

export function Display({
  children,
  size = 32,
  tint = color.ink,
}: {
  children: ReactNode;
  size?: number;
  tint?: string;
}) {
  return (
    <Text
      style={[
        fontStyle('display', 800),
        {
          fontSize: size,
          lineHeight: Math.round(size * 1.1),
          letterSpacing: -0.02 * size,
          color: tint,
        },
      ]}
    >
      {children}
    </Text>
  );
}

export function Body({
  children,
  muted = false,
  strong = false,
  small = false,
  tint,
  center = false,
}: {
  children: ReactNode;
  muted?: boolean;
  strong?: boolean;
  small?: boolean;
  tint?: string;
  center?: boolean;
}) {
  return (
    <Text
      style={[
        textStyle(small ? 'small' : strong ? 'body-strong' : 'body'),
        small && strong && fontStyle('text', 900),
        { color: tint ?? (muted ? color.muted : color.ink) },
        center && styles.center,
      ]}
    >
      {children}
    </Text>
  );
}

// A white card with a hairline border, or a quiet blue one.
export function Panel({
  children,
  tint = false,
  style,
}: {
  children: ReactNode;
  tint?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.panel, tint && styles.panelTint, style]}>
      {children}
    </View>
  );
}

export function IconTile({
  icon,
  ground = color['blue-tint'],
  tint = color['blue-deep'],
}: {
  icon: IconName;
  ground?: string;
  tint?: string;
}) {
  return (
    <View style={[styles.tile, { backgroundColor: ground }]}>
      <Icon name={icon} tint={tint} />
    </View>
  );
}

// A list row: an icon tile, a title and a line under it, and a blue note or link on the right.
export function Row({
  icon,
  iconGround,
  title,
  detail,
  note,
  onPress,
  label,
}: {
  icon?: IconName;
  iconGround?: string;
  title: string;
  detail?: string;
  note?: string;
  onPress?: () => void;
  label?: string;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      disabled={!onPress}
      onPress={onPress}
      style={styles.row}
    >
      {icon ? <IconTile icon={icon} ground={iconGround} /> : null}
      <View style={styles.rowText}>
        <Text style={styles.rowTitle}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {note ? <Text style={styles.rowNote}>{note}</Text> : null}
    </Pressable>
  );
}

// A label and a value on one line, for receipts and details.
export function Line({
  label,
  value,
  strong = false,
  last = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
  last?: boolean;
}) {
  return (
    <View style={[styles.line, last && styles.lineLast]}>
      <Text style={[styles.lineLabel, strong && styles.bold]}>{label}</Text>
      <Text style={[styles.lineValue, styles.bold]}>{value}</Text>
    </View>
  );
}

// A row of segments, the first `filled` of them in the `on` colour.
export function Segments({
  filled,
  total,
  on,
  off,
}: {
  filled: number;
  total: number;
  on: string;
  off: string;
}) {
  return (
    <View style={styles.segments} accessibilityElementsHidden>
      {Array.from({ length: total }, (_, i) => (
        <View
          key={i}
          style={[styles.segment, { backgroundColor: i < filled ? on : off }]}
        />
      ))}
    </View>
  );
}

export function TextLink({
  label,
  onPress,
}: {
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.link}>
      <Text style={styles.linkText}>{label}</Text>
    </Pressable>
  );
}

// A finished step: a green circle with a tick, a headline and a line under it.
export function Done({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.done}>
      <View style={styles.doneMark}>
        <Icon name="check" size={40} tint={color.ink} />
      </View>
      <Display size={26}>{title}</Display>
      <Body muted center>
        {body}
      </Body>
    </View>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <View style={styles.notice} accessibilityRole="alert">
      <Text style={styles.noticeText}>{children}</Text>
    </View>
  );
}

// A search field with the magnifier, as on the shop and shopping list screens.
export function SearchBox({
  value,
  onChange,
  onSubmit,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  placeholder: string;
}) {
  return (
    <View style={styles.search}>
      <Icon name="search" size={20} tint={color.muted} />
      <TextInput
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={color.muted}
        accessibilityLabel={placeholder}
        returnKeyType="search"
        style={styles.searchInput}
      />
    </View>
  );
}

// Add, or minus, the count and plus once something is in.
export function Stepper({
  quantity,
  onChange,
  addLabel,
  name,
  disabled = false,
}: {
  quantity: number;
  onChange: (quantity: number) => void;
  addLabel: string;
  name: string;
  disabled?: boolean;
}) {
  const t = useT();
  if (quantity === 0)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${addLabel}, ${name}`}
        disabled={disabled}
        onPress={() => onChange(1)}
        style={styles.add}
      >
        <Text style={styles.rowNote}>{addLabel}</Text>
      </Pressable>
    );
  return (
    <View style={styles.stepper}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('shopper.basket.less', { name })}
        disabled={disabled}
        onPress={() => onChange(quantity - 1)}
        style={styles.step}
      >
        <Text style={styles.stepText}>{'−'}</Text>
      </Pressable>
      <Text style={styles.count}>{quantity}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('shopper.basket.more', { name })}
        disabled={disabled}
        onPress={() => onChange(quantity + 1)}
        style={styles.step}
      >
        <Text style={styles.stepText}>{'+'}</Text>
      </Pressable>
    </View>
  );
}

// A row with a trailing control, such as a stepper or a tick box.
export function ItemRow({
  title,
  detail,
  children,
  leading,
  struck = false,
}: {
  title: string;
  detail?: string;
  children?: ReactNode;
  leading?: ReactNode;
  struck?: boolean;
}) {
  return (
    <View style={styles.row}>
      {leading}
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, struck && styles.struck]}>{title}</Text>
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {children}
    </View>
  );
}

// One choice of a few, as tiles: the bill kinds and the networks.
export function Choices<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <View
      style={styles.choices}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            onPress={() => onChange(o.value)}
            style={[styles.choice, on && styles.choiceOn]}
          >
            <Text style={styles.choiceText}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 20, gap: space[4], flexGrow: 1 },
  header: {
    minHeight: touchTargetMin,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space[3],
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    flexShrink: 1,
  },
  title: {
    ...fontStyle('display', 800),
    fontSize: 21,
    lineHeight: 26,
    letterSpacing: -0.4,
    color: color.ink,
    flexShrink: 1,
  },
  footer: { paddingHorizontal: 20, paddingBottom: 20, gap: space[3] },
  iconButton: {
    width: touchTargetMin,
    height: touchTargetMin,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: color.line,
    backgroundColor: color.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButtonDark: { borderColor: color.muted, backgroundColor: 'transparent' },
  dot: {
    position: 'absolute',
    top: 9,
    right: 10,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: color.zobo,
  },
  center: { textAlign: 'center' },
  panel: {
    backgroundColor: color.white,
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: 16,
    padding: space[4],
    gap: 10,
  },
  panelTint: { backgroundColor: color['blue-tint'], borderWidth: 0 },
  tile: {
    width: touchTargetMin,
    height: touchTargetMin,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    paddingVertical: space[3],
    borderBottomWidth: 1,
    borderBottomColor: ROW_LINE,
    minHeight: touchTargetMin,
  },
  rowText: { flex: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  choice: {
    flexGrow: 1,
    minWidth: 96,
    minHeight: 50,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: color.line,
    paddingHorizontal: space[3],
    justifyContent: 'center',
  },
  choiceOn: { borderColor: color.blue, backgroundColor: color['blue-tint'] },
  choiceText: {
    ...fontStyle('text', 900),
    fontSize: 14,
    color: color['blue-deep'],
  },
  struck: { textDecorationLine: 'line-through', color: color.muted },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    height: 50,
    borderWidth: 1.5,
    borderColor: color.line,
    borderRadius: 14,
    paddingHorizontal: 14,
  },
  searchInput: {
    flex: 1,
    height: '100%',
    ...fontStyle('text', 400),
    fontSize: 15,
    color: color.ink,
  },
  add: {
    minHeight: touchTargetMin,
    minWidth: touchTargetMin,
    justifyContent: 'center',
    alignItems: 'flex-end',
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: space[1] },
  step: {
    width: 36,
    height: touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { ...fontStyle('text', 900), fontSize: 20, color: color.blue },
  count: {
    ...fontStyle('text', 900),
    fontSize: 15,
    minWidth: 20,
    textAlign: 'center',
    color: color.ink,
  },
  rowTitle: { ...fontStyle('text', 700), fontSize: 15, color: color.ink },
  rowDetail: { ...textStyle('small'), fontSize: 13, color: color.muted },
  rowNote: { ...fontStyle('text', 900), fontSize: 15, color: color.blue },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: space[3],
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: ROW_LINE,
  },
  lineLast: { borderBottomWidth: 0 },
  lineLabel: { ...fontStyle('text', 400), fontSize: 14, color: color.ink },
  lineValue: {
    fontSize: 14,
    color: color.ink,
    flexShrink: 1,
    textAlign: 'right',
  },
  bold: fontStyle('text', 900),
  segments: { flexDirection: 'row', gap: space[1] },
  segment: { flex: 1, height: 10, borderRadius: 999 },
  link: { minHeight: touchTargetMin, justifyContent: 'center' },
  linkText: { ...fontStyle('text', 900), fontSize: 14, color: color.blue },
  done: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[3],
    paddingHorizontal: space[4],
  },
  doneMark: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: color.ugu,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notice: {
    backgroundColor: color['yellow-soft'],
    borderRadius: 12,
    padding: space[3],
  },
  noticeText: { ...textStyle('small'), color: color.ink },
});
