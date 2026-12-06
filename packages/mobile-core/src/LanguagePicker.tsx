import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useLanguage, useT, useTranslator } from '../../ui/src/i18n.js';
import type { Status } from './StateView.js';
import {
  color,
  fontStyle,
  radius,
  space,
  textStyle,
  touchTargetMin,
} from './theme.js';

// Every installed pack by its own name. Choosing one re-renders the app at once and
// saves the choice to the account through the translator.
export function LanguagePicker() {
  const translator = useTranslator();
  const language = useLanguage();
  const t = useT();
  const [status, setStatus] = useState<Status>('ready');

  async function choose(code: string) {
    setStatus('loading');
    try {
      await translator.setLanguage(code);
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }

  return (
    <View style={styles.wrap}>
      <Text accessibilityRole="header" style={styles.title}>
        {t('settings.language')}
      </Text>
      <Text style={styles.hint}>{t('settings.languageHint')}</Text>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={t('language.choose')}
        style={styles.list}
      >
        {translator.languages().map(({ code, name }) => {
          const selected = code === language;
          return (
            <Pressable
              key={code}
              accessibilityRole="radio"
              accessibilityState={{
                checked: selected,
                disabled: status === 'loading',
              }}
              aria-checked={selected}
              disabled={status === 'loading'}
              onPress={() => void choose(code)}
              style={[styles.option, selected ? styles.selected : null]}
            >
              <Text
                style={[styles.name, selected ? styles.nameSelected : null]}
              >
                {name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {status === 'error' ? (
        <Text accessibilityRole="alert" style={styles.hint}>
          {t('state.error')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[2] },
  title: { ...textStyle('title'), color: color.ink },
  hint: { ...textStyle('small'), color: color.muted, marginBottom: space[2] },
  list: { gap: space[2] },
  option: {
    minHeight: touchTargetMin,
    justifyContent: 'center',
    paddingHorizontal: space[4],
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: color.line,
    backgroundColor: color.white,
  },
  selected: { borderColor: color.blue, backgroundColor: color['blue-tint'] },
  name: { ...textStyle('body'), color: color.ink },
  nameSelected: { ...fontStyle('text', 700) },
});
