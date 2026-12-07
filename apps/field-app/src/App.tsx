import { useEffect, useMemo, useState } from 'react';
import { FIELD_WORK_SYNC_RETRY_SECONDS } from '../../../packages/config/params.js';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  apiMode,
  createApi,
  type ChappiApi,
} from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import {
  MemoryStore,
  type KeyValueStore,
} from '../../../packages/mobile-core/src/offline.js';
import {
  I18nProvider,
  SyncBadge,
  color,
  space,
  textStyle,
  touchTargetMin,
  useT,
} from '../../../packages/mobile-core/src/index.js';
import { Field, type PlanItem, type Prospect } from './field.js';
import { FieldSync, type FieldSyncState } from './sync.js';
import { SavedOffline, SyncDone, SyncScreen } from './screens/Sync.js';
import type { Device } from './device.js';
import {
  FieldWork,
  type FieldAudit,
  type FollowUp,
  type KitRequest,
} from './fieldwork.js';
import { Onboard } from './onboarding.js';
import { AuditDone, AuditForm, AuditsScreen } from './screens/Audits.js';
import {
  FollowUpSaved,
  FollowUpsScreen,
  ShopFollowUp,
} from './screens/FollowUp.js';
import { KitRequested, KitScreen } from './screens/Kit.js';
import { MeScreen } from './screens/Me.js';
import {
  KitAndTestSale,
  OnboardDetails,
  Onboarded,
  OwnerSetup,
  PhotoLocation,
} from './screens/Onboard.js';
import { EnterCode, SignIn } from './screens/SignIn.js';
import { NotInterested, TodayScreen, Visit } from './screens/Today.js';
import { Session, type FieldRole } from './session.js';
import { Team, type FieldAgent } from './team.js';
import {
  AgentScreen,
  CityScreen,
  RideAlongBooked,
  TeamScreen,
} from './screens/Team.js';

export type Place =
  | 'signIn'
  | 'code'
  | 'today'
  | 'visit'
  | 'notInterested'
  | 'onboard'
  | 'ownerSetup'
  | 'photoLocation'
  | 'onboardKit'
  | 'onboarded'
  | 'followUps'
  | 'shopFollowUp'
  | 'followUpSaved'
  | 'audits'
  | 'audit'
  | 'auditDone'
  | 'kit'
  | 'kitRequested'
  | 'team'
  | 'agent'
  | 'rideAlongBooked'
  | 'city'
  | 'savedOffline'
  | 'sync'
  | 'syncDone'
  | 'me';

type Tab = {
  place: Place;
  key:
    | 'field.tab.today'
    | 'field.tab.onboard'
    | 'field.tab.followUp'
    | 'field.tab.audits'
    | 'field.tab.team'
    | 'field.tab.city'
    | 'field.tab.me';
};
const AGENT_TABS: Tab[] = [
  { place: 'today', key: 'field.tab.today' },
  { place: 'onboard', key: 'field.tab.onboard' },
  { place: 'followUps', key: 'field.tab.followUp' },
  { place: 'audits', key: 'field.tab.audits' },
  { place: 'me', key: 'field.tab.me' },
];
// Each role sees its own work: supervisors their team, city managers their city.
const TABS: Record<FieldRole, Tab[]> = {
  field_agent: AGENT_TABS,
  field_supervisor: [
    { place: 'team', key: 'field.tab.team' },
    { place: 'me', key: 'field.tab.me' },
  ],
  city_manager: [
    { place: 'city', key: 'field.tab.city' },
    { place: 'me', key: 'field.tab.me' },
  ],
};
const HOME: Record<FieldRole, Place> = {
  field_agent: 'today',
  field_supervisor: 'team',
  city_manager: 'city',
};

// Where Back goes from each screen that is not a tab; the type makes every such screen name one.
type Inner = Exclude<
  Place,
  | 'signIn'
  | 'today'
  | 'onboard'
  | 'followUps'
  | 'audits'
  | 'team'
  | 'city'
  | 'me'
>;
const PARENT: Record<Inner, Place> = {
  code: 'signIn',
  visit: 'today',
  notInterested: 'visit',
  ownerSetup: 'onboard',
  photoLocation: 'ownerSetup',
  onboardKit: 'photoLocation',
  onboarded: 'today',
  shopFollowUp: 'followUps',
  followUpSaved: 'followUps',
  audit: 'audits',
  auditDone: 'audits',
  kit: 'me',
  kitRequested: 'me',
  agent: 'team',
  rideAlongBooked: 'team',
  savedOffline: 'today',
  sync: 'me',
  syncDone: 'me',
};

export interface AppConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
  // Where the phone keeps field work done offline; memory only when not given.
  store?: KeyValueStore;
  // The phone's camera and GPS; Root passes the Expo implementation.
  device: Device;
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
  const phoneStore = useMemo(() => config.store ?? new MemoryStore(), [config]);
  const userId = session.me?.id ?? '';
  const sync = useMemo(
    () => new FieldSync(session.api, phoneStore, userId, config.newId),
    [userId],
  );
  const [syncState, setSyncState] = useState<FieldSyncState>(sync.state);
  // Work saved offline is sent at sign-in and every retry interval while any waits.
  useEffect(() => {
    if (!userId) return;
    const stop = sync.subscribe(() => setSyncState(sync.state));
    void sync.refresh().then(async () => {
      if (sync.state.pending > 0) await sync.sync();
    });
    const timer = setInterval(() => {
      if (sync.state.pending > 0 && !sync.state.syncing) void sync.sync();
    }, FIELD_WORK_SYNC_RETRY_SECONDS * 1000);
    return () => {
      stop();
      clearInterval(timer);
    };
  }, [sync]);
  const field = useMemo(
    () => new Field(session.api, config.newId, sync),
    [sync],
  );
  const [place, setPlace] = useState<Place>(start);
  const [prospectId, setProspectId] = useState('');
  const [prospect, setProspect] = useState<Prospect | null>(null);
  const [onboard, setOnboard] = useState<Onboard>(
    () => new Onboard(session.api, config.device, config.newId),
  );
  // A fresh onboarding, for a planned shop or one found on the street.
  const startOnboarding = (from: Prospect | null) => {
    setProspect(from);
    setOnboard(new Onboard(session.api, config.device, config.newId));
    setPlace('onboard');
  };

  const work = useMemo(
    () => new FieldWork(session.api, config.device, config.newId, sync),
    [sync],
  );
  const savedOffline = () => setPlace('savedOffline');
  const [storeId, setStoreId] = useState('');
  const [followUp, setFollowUp] = useState<FollowUp | null>(null);
  const [audit, setAudit] = useState<FieldAudit | null>(null);
  const [kitRequest, setKitRequest] = useState<KitRequest | null>(null);
  const team = useMemo(() => new Team(session.api, config.newId), [session]);
  const [agentId, setAgentId] = useState('');
  const [booked, setBooked] = useState<FieldAgent | null>(null);
  const openFollowUp = (id: string) => {
    setStoreId(id);
    setPlace('shopFollowUp');
  };
  // Each plan item opens its own work: a visit, a follow-up or an audit.
  const open = async (item: PlanItem) => {
    if (item.kind === 'new_shop') {
      setProspectId(item.id);
      setPlace('visit');
    } else if (item.kind === 'follow_up') openFollowUp(item.id);
    else {
      const found = (await work.audits())?.find((a) => a.id === item.id);
      if (found) {
        setAudit(found);
        setPlace('audit');
      }
    }
  };

  const screen = (() => {
    switch (place) {
      case 'signIn':
        return <SignIn session={session} onSent={() => setPlace('code')} />;
      case 'code':
        return (
          <EnterCode
            session={session}
            onSignedIn={() => setPlace(HOME[session.role!])}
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
            onOnboard={startOnboarding}
            onNotInterested={(p) => {
              setProspect(p);
              setPlace('notInterested');
            }}
            onDone={() => setPlace('today')}
            onOffline={savedOffline}
          />
        );
      case 'notInterested':
        return (
          <NotInterested
            field={field}
            prospect={prospect!}
            onDone={() => setPlace('today')}
            onOffline={savedOffline}
          />
        );
      case 'onboard':
        return (
          <OnboardDetails
            key={onboard.onboarding?.id ?? 'new'}
            onboard={onboard}
            prospect={prospect}
            onNext={() => setPlace('ownerSetup')}
          />
        );
      case 'ownerSetup':
        return (
          <OwnerSetup
            onboard={onboard}
            onNext={() => setPlace('photoLocation')}
          />
        );
      case 'photoLocation':
        return (
          <PhotoLocation
            onboard={onboard}
            onNext={() => setPlace('onboardKit')}
          />
        );
      case 'kit':
        return (
          <KitAndTestSale
            onboard={onboard}
            onFinished={() => setPlace('onboarded')}
          />
        );
      case 'onboarded':
        return <Onboarded onboard={onboard} onNext={() => setPlace('today')} />;
      case 'followUps':
        return <FollowUpsScreen work={work} onOpen={openFollowUp} />;
      case 'shopFollowUp':
        return (
          <ShopFollowUp
            work={work}
            storeId={storeId}
            onOffline={savedOffline}
            onSaved={(f) => {
              setFollowUp(f);
              setPlace('followUpSaved');
            }}
          />
        );
      case 'followUpSaved':
        return (
          <FollowUpSaved
            followUp={followUp!}
            onBack={() => setPlace('followUps')}
          />
        );
      case 'audits':
        return (
          <AuditsScreen
            work={work}
            onOpen={(a) => {
              setAudit(a);
              setPlace('audit');
            }}
          />
        );
      case 'audit':
        return (
          <AuditForm
            work={work}
            audit={audit!}
            onOffline={savedOffline}
            onSubmitted={(a) => {
              setAudit(a);
              setPlace('auditDone');
            }}
          />
        );
      case 'auditDone':
        return <AuditDone audit={audit!} onBack={() => setPlace('audits')} />;
      case 'kit':
        return (
          <KitScreen
            work={work}
            onSent={(r) => {
              setKitRequest(r);
              setPlace('kitRequested');
            }}
          />
        );
      case 'team':
        return (
          <TeamScreen
            team={team}
            onOpen={(id) => {
              setAgentId(id);
              setPlace('agent');
            }}
          />
        );
      case 'agent':
        return (
          <AgentScreen
            team={team}
            agentId={agentId}
            onBooked={(a) => {
              setBooked(a);
              setPlace('rideAlongBooked');
            }}
          />
        );
      case 'rideAlongBooked':
        return (
          <RideAlongBooked agent={booked!} onBack={() => setPlace('team')} />
        );
      case 'city':
        return <CityScreen team={team} />;
      case 'savedOffline':
        return <SavedOffline onBack={() => setPlace('today')} />;
      case 'sync':
        return <SyncScreen sync={sync} onSent={() => setPlace('syncDone')} />;
      case 'syncDone':
        return <SyncDone sync={sync} onBack={() => setPlace('me')} />;
      case 'kitRequested':
        return (
          <KitRequested request={kitRequest!} onBack={() => setPlace('me')} />
        );
      case 'me':
        return (
          <MeScreen
            session={session}
            field={field}
            onKit={() => setPlace('kit')}
            onSync={() => setPlace('sync')}
            onSignOut={() => {
              session.signOut();
              setPlace('signIn');
            }}
          />
        );
    }
  })();

  const tabs = session.role ? TABS[session.role] : [];
  const tabbed = tabs.some((tab) => tab.place === place);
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
      {tabbed && (syncState.pending > 0 || !syncState.online) ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('field.sync.badge')}
          onPress={() => setPlace('sync')}
          style={styles.badge}
        >
          <SyncBadge {...syncState} />
        </Pressable>
      ) : null}
      <View style={styles.main}>{screen}</View>
      {tabbed ? (
        <View style={styles.tabs} accessibilityRole="tablist">
          {tabs.map((tab) => (
            <Pressable
              key={tab.place}
              accessibilityRole="tab"
              accessibilityState={{ selected: place === tab.place }}
              onPress={() =>
                tab.place === 'onboard'
                  ? startOnboarding(null)
                  : setPlace(tab.place)
              }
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
  badge: { paddingHorizontal: space[4], paddingTop: space[2] },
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
