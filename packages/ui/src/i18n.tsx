import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  Translator,
  type MessageKey,
  type Values,
} from '../../i18n/src/index.mjs';

const I18nContext = createContext<Translator | null>(null);

export function I18nProvider({
  translator,
  children,
}: {
  translator: Translator;
  children: ReactNode;
}) {
  return (
    <I18nContext.Provider value={translator}>{children}</I18nContext.Provider>
  );
}

export function useTranslator(): Translator {
  const translator = useContext(I18nContext);
  if (!translator) throw new Error('Wrap the app in I18nProvider');
  return translator;
}

// Re-renders every subscribed component the moment the language changes, without a reload.
export function useLanguage(): string {
  const translator = useTranslator();
  const subscribe = useCallback(
    (onChange: () => void) => translator.subscribe(onChange),
    [translator],
  );
  return useSyncExternalStore(
    subscribe,
    () => translator.language,
    () => translator.language,
  );
}

export function useT(): (key: MessageKey, values?: Values) => string {
  const translator = useTranslator();
  const language = useLanguage();
  // language is a dependency so the returned function changes identity with the language.
  return useCallback(
    (key: MessageKey, values?: Values) => translator.t(key, values),
    [translator, language],
  );
}
