import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  apiMode,
  createApi,
  type ChappiApi,
} from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import {
  I18nProvider,
  color,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import { Field, type PlanItem, type Prospect } from './field.js';
import { MeScreen } from './screens/Me.js';
import { EnterCode, SignIn } from './screens/SignIn.js';
import { NotInterested, TodayScreen, Visit } from './screens/Today.js';
import { Session } from './session.js';

export type Place =
  | 'signIn'
  | 'code'
  | 'today'
  | 'visit'
  | 'notInterested'
  | 'me';

const TABS: { place: Place; key: 'field.tab.today' | 'field.tab.me' }[] = [
  { place: 'today', key: 'field.tab.today' },
  { place: 'me', key: 'field.tab.me' },
];

// Where Back goes from each screen that is not a tab; the type makes every such screen name one.
type Inner = Exclude<Place, 'signIn' | 'today' | 'me'>;
const PARENT: Record<Inner, Place> = {
  code: 'signIn',
  visit: 'today',
  notInterested: 'visit',
};

export interface AppConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
}

// In mock mode the whole API runs inside the app, so it works in Expo Go with no server.
export function makeApi(
  config: AppConfig,
  token: () => string | null,
): ChappiApi {
  return createApi({
    mode: apiMode(config.mode),
    baseUrl: config.baseUrl,
    token,
    newKey: config.newId,
  });
}

export function App({
  config,
  start = 'signIn',
}: {
  config: AppConfig;
  start?: Place;
}) {
  const translator = useMemo(() => new Translator(), []);
  return (
    <I18nProvider translator={translator}>
      <Shell config={config} start={start} />
    </I18nProvider>
  );
}

function Shell({ config, start }: { config: AppConfig; start: Place }) {
  const t = useT();
  const session = useMemo(() => {
    const holder: { session?: Session } = {};
    holder.session = new Session(
      makeApi(config, () => holder.session?.token ?? null),
      config.newId,
    );
    return holder.session;
  }, [config]);
  const field = useMemo(() => new Field(session.api, config.newId), [session]);
  const [place, setPlace] = useState<Place>(start);
  const [prospectId, setProspectId] = useState('');
  const [prospect, setProspect] = useState<Prospect | null>(null);

  const open = (item: PlanItem) => {
    if (item.kind !== 'new_shop') return;
    setProspectId(item.id);
    setPlace('visit');
  };

  const screen = (() => {
    switch (place) {
      case 'signIn':
        return <SignIn session={session} onSent={() => setPlace('code')} />;
      case 'code':
        return (
          <EnterCode
            session={session}
            onSignedIn={() => setPlace('today')}
            onBack={() => setPlace('signIn')}
          />
        );
      case 'today':
        return (
          <TodayScreen
            field={field}
            firstName={session.me?.name.split(' ')[0] ?? ''}
            onOpen={open}
          />
        );
      case 'visit':
        return (
          <Visit
            field={field}
            prospectId={prospectId}
            onNotInterested={(p) => {
              setProspect(p);
              setPlace('notInterested');
            }}
            onDone={() => setPlace('today')}
          />
        );
      case 'notInterested':
        return (
          <NotInterested
            field={field}
            prospect={prospect!}
            onDone={() => setPlace('today')}
          />
        );
      case 'me':
        return (
          <MeScreen
            session={session}
            field={field}
            onSignOut={() => {
              session.signOut();
              setPlace('signIn');
            }}
          />
        );
    }
  })();

  const tabbed = TABS.some((tab) => tab.place === place);
  const parent = (PARENT as Partial<Record<Place, Place>>)[place];
  // The phone's back button follows the same map; on a tab it leaves the app as usual.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!parent) return false;
      setPlace(parent);
      return true;
    });
    return () => sub.remove();
  }, [parent]);
  return (
    <View style={styles.app}>
      {parent ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setPlace(parent)}
          style={styles.back}
        >
          <Text style={styles.backText}>{t('action.back')}</Text>
        </Pressable>
      ) : null}
      <View style={styles.main}>{screen}</View>
      {tabbed ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((tab) => (
            <Pressable
              key={tab.place}
              accessibilityRole="tab"
              accessibilityState={{ selected: place === tab.place }}
              onPress={() => setPlace(tab.place)}
              style={styles.tab}
            >
              <Text
                style={[styles.tabText, place === tab.place && styles.tabOn]}
              >
                {t(tab.key)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: color.white },
  main: { flex: 1 },
  back: {
    minHeight: touchTargetMin,
    justifyContent: 'center',
    paddingHorizontal: space[4],
  },
  backText: { ...textStyle('body-strong'), color: color['blue-deep'] },
  tabs: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: color.line,
    backgroundColor: color.white,
  },
  tab: {
    flex: 1,
    minHeight: touchTargetMin,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabText: { ...textStyle('small'), color: color.muted },
  tabOn: { color: color['blue-deep'] },
});
