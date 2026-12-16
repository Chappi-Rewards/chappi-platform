import React, { useEffect, useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { api, Account, ApiError, LedgerEntry, StoreInfo, Product, ShoppingList, AppNotification, onSessionChange, readSession, type CheckInState, type Session } from './src/api';
import { isOn } from './src/flags';
import { pointsFor, POINT_VALUE_TEXT } from './src/points';
import { notify, session } from './src/platform';
import { checkForUpdate, fromWebsite, type UpdateOffer } from './src/updates';

declare const process: { env: { EXPO_PUBLIC_TEST_SERVER?: string } };
const TEST_VERSION = process.env.EXPO_PUBLIC_TEST_SERVER === '1';
import { View, Text, ScrollView, TouchableOpacity, TextInput, StatusBar, StyleSheet, BackHandler, Linking, Platform, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Home, Store, ScanLine, Gift, UserRound, Bell, ChevronRight, Clock3, ShoppingBasket, Flame, CircleHelp, Shield, FileText, X, Phone, Globe, Zap, Check, ArrowLeft, History, Plus, Minus, TicketPercent } from 'lucide-react-native';

type Tab = 'Home'|'Stores'|'Scan'|'Redeem'|'Profile';
type Screen = 'main'|'history'|'missions'|'shopping'|'notifications'|'security'|'faqs'|'support'|'privacy'|'terms'|'storeDetail';
type RewardType = 'Airtime'|'Data'|'Electricity';
type RedemptionModal =
  | { type: 'notice'; title: string; message: string }
  | { type: 'provider'; providers: string[] }
  | { type: 'preview'; rewardType: RewardType; network: string; amount: number; pointsCost: number };
const BLUE = '#2864F5';
const PALE = '#F4F7FF';
const INK = '#17233C';
const MUTED = '#8A94A8';
const money = (n:number) => `₦${n.toLocaleString('en-NG')}`;

const SESSION_STORAGE_KEY = 'chappi_session_v1';
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Something went wrong.';
function AppButton({title,onPress,disabled=false}: {title:string;onPress:()=>void;disabled?:boolean}) {
  return <TouchableOpacity activeOpacity={0.85} onPress={onPress} disabled={disabled} style={[s.primaryButton, disabled && {opacity:.45}]}><Text style={s.primaryButtonText}>{title}</Text></TouchableOpacity>;
}
function Header({title,onBack,right}: {title:string;onBack?:()=>void;right?:React.ReactNode}) {
  return <View style={s.headerRow}>{onBack ? <TouchableOpacity onPress={onBack} style={s.backButton}><ArrowLeft size={20} color={INK}/></TouchableOpacity> : <View style={{width:36}}/>}<Text style={s.headerTitle}>{title}</Text><View style={{width:36,alignItems:'flex-end'}}>{right}</View></View>;
}
function Card({children,style}:{children:React.ReactNode;style?:StyleProp<ViewStyle>}){return <View style={[s.card,style]}>{children}</View>}

function AppContent() {
  const [tab,setTab] = useState<Tab>('Home');
  const [screen,setScreen] = useState<Screen>('main');
  const [token, setToken] = useState<Session | null>(null);
  const [checkIn, setCheckIn] = useState<CheckInState | null>(null);
  const [unread, setUnread] = useState(0);
  const [productQuery, setProductQuery] = useState('');
  const [account, setAccount] = useState<Account | null>(null);
  const [update, setUpdate] = useState<UpdateOffer | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [loginPhone, setLoginPhone] = useState('');
  const [loginCode, setLoginCode] = useState('');
  const [codeRequested, setCodeRequested] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [checkinBusy, setCheckinBusy] = useState(false);
  const checkinInFlight = useRef(false);
  const [history, setHistory] = useState<LedgerEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [storesList, setStoresList] = useState<StoreInfo[]>([]);
  const [storesLoading, setStoresLoading] = useState(false);
  const [storesError, setStoresError] = useState('');
  const [scanBusy, setScanBusy] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [shoppingList, setShoppingList] = useState<ShoppingList | null>(null);
  const [shoppingLoading, setShoppingLoading] = useState(false);
  const [shoppingError, setShoppingError] = useState('');
  const [shoppingAttempt, setShoppingAttempt] = useState(0);
  const [shoppingBusy, setShoppingBusy] = useState(false);
  const shoppingInFlight = useRef(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState('');
  const [notificationsAttempt, setNotificationsAttempt] = useState(0);
  const [notificationsBusy, setNotificationsBusy] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const scanHandled = useRef(false);
  const points = account?.points ?? 0;
  const hasCheckedInToday = checkIn?.checkedInToday ?? false;
  const currentStreak = checkIn?.streak ?? 0;
  // The bar fills over the first 10 days in a row; from the 11th, each day earns 2 points.
  const streakDay = Math.min(currentStreak, 10);
  const [rewardType,setRewardType] = useState<RewardType>('Airtime');
  const [network,setNetwork] = useState('');
  const [phone,setPhone] = useState('');
  const [meterNumber,setMeterNumber] = useState('');
  const [amount,setAmount] = useState('500');
  const [activeStore,setActiveStore] = useState<StoreInfo | null>(null);
  const [redemptionModal,setRedemptionModal] = useState<RedemptionModal | null>(null);
  const pointsCost = pointsFor(Number(amount));

  const openTab = (t:Tab) => { setScanning(false); setScreen('main'); setTab(t); };
  const back = () => { if (screen !== 'main') setScreen('main'); else setTab('Home'); };

  // The Android app from chappi.store checks once per launch for a newer build.
  useEffect(() => {
    if (!fromWebsite()) return;
    void checkForUpdate().then(setUpdate);
  }, []);

  useEffect(() => {
    // Android's back button; browsers have their own.
    if (Platform.OS === 'web') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (redemptionModal) {
        setRedemptionModal(null);
        return true;
      }
      if (scanning) {
        setScanning(false);
        return true;
      }
      if (screen !== 'main') {
        setScreen('main');
        return true;
      }

      if (tab !== 'Home') {
        setTab('Home');
        return true;
      }

      return false;
    });

    return () => subscription.remove();
  }, [screen, tab, redemptionModal, scanning]);
  // A renewed session is kept for the next launch; an ended one is forgotten.
  useEffect(() => {
    onSessionChange((next) => {
      if (next) {
        void session.set(SESSION_STORAGE_KEY, JSON.stringify(next));
        setToken(next);
      } else {
        void session.remove(SESSION_STORAGE_KEY);
        setToken(null);
        setAccount(null);
      }
    });
  }, []);

  // Today's check-in and the unread count, once signed in.
  useEffect(() => {
    if (!token) return;
    let active = true;
    api.checkInState(token).then(state => { if (active) setCheckIn(state); }).catch(() => undefined);
    api.notifications(token).then(result => { if (active) setUnread(result.unread); }).catch(() => undefined);
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    let mounted = true;
    const restoreSession = async () => {
      setSessionLoading(true);
      setSessionError('');
      try {
        const saved = readSession(await session.get(SESSION_STORAGE_KEY));
        if (saved) {
          try {
            const result = await api.account(saved);
            if (mounted) { setToken(saved); setAccount(result); }
          } catch (error) {
            // The session has ended (the refresh token was used or revoked): sign in again.
            if (error instanceof ApiError && error.status === 401) await session.remove(SESSION_STORAGE_KEY);
            else throw error;
          }
        } else {
          await session.remove(SESSION_STORAGE_KEY);
        }
      } catch (error) {
        if (mounted) setSessionError(errorMessage(error));
      } finally {
        if (mounted) setSessionLoading(false);
      }
    };
    restoreSession();
    return () => { mounted = false; };
  }, [sessionAttempt]);

  useEffect(() => {
    if (screen !== 'history' || !token) return;
    let active = true;
    setHistoryLoading(true);
    setHistoryError('');
    api.history(token).then(result => {
      if (active) setHistory(result.entries);
    }).catch(error => {
      if (active) { setHistory([]); setHistoryError(errorMessage(error)); }
    }).finally(() => { if (active) setHistoryLoading(false); });
    return () => { active = false; };
  }, [screen, token]);

  useEffect(() => {
    if (tab !== 'Stores' || screen !== 'main' || !token) return;
    let active = true;
    setStoresLoading(true);
    setStoresError('');
    api.stores(token).then(result => {
      if (active) setStoresList(result.stores);
    }).catch(error => {
      if (active) { setStoresList([]); setStoresError(errorMessage(error)); }
    }).finally(() => { if (active) setStoresLoading(false); });
    return () => { active = false; };
  }, [tab, screen, token]);

  useEffect(() => {
    if (screen !== 'shopping' || !token) return;
    let active = true;
    setShoppingLoading(true);
    setShoppingError('');
    api.shoppingList(token).then(list => {
      if (active) setShoppingList(list);
    }).catch(error => {
      if (active) { setShoppingList(null); setShoppingError(errorMessage(error)); }
    }).finally(() => { if (active) setShoppingLoading(false); });
    return () => { active = false; };
  }, [screen, token, shoppingAttempt]);

  useEffect(() => {
    if (screen !== 'notifications' || !token) return;
    let active = true;
    setNotificationsLoading(true);
    setNotificationsError('');
    api.notifications(token).then(result => {
      if (active) { setNotifications(result.notifications); setUnread(result.unread); }
    }).catch(error => {
      if (active) { setNotifications([]); setNotificationsError(errorMessage(error)); }
    }).finally(() => { if (active) setNotificationsLoading(false); });
    return () => { active = false; };
  }, [screen, token, notificationsAttempt]);

  const markNotificationsRead = async () => {
    if (!token || notificationsBusy) return;
    setNotificationsBusy(true);
    try {
      const result = await api.markNotificationsRead(token);
      setUnread(result.unread);
      setNotificationsAttempt(value => value + 1);
    } catch (error) {
      notify('Could not update notifications', errorMessage(error));
    } finally {
      setNotificationsBusy(false);
    }
  };

  const [productsBusy, setProductsBusy] = useState(false);
  const searchProducts = async () => {
    if (!token || !productQuery.trim()) return;
    setProductsBusy(true);
    try { setProducts((await api.searchProducts(token, productQuery)).products); }
    catch (error) { notify('Search unavailable', errorMessage(error)); }
    finally { setProductsBusy(false); }
  };
  const updateShoppingItem = async (id: string, quantity: number) => {
    if (!token || shoppingInFlight.current) return;
    shoppingInFlight.current = true;
    setShoppingBusy(true);
    try { setShoppingList(await api.updateShoppingItem(token, id, quantity)); }
    catch (error) {
      notify('Could not update shopping list', `${errorMessage(error)} Refresh your list before retrying.`);
    } finally {
      shoppingInFlight.current = false;
      setShoppingBusy(false);
    }
  };

  const handleCheckIn = async () => {
    if (!token || checkinInFlight.current || hasCheckedInToday) return;
    checkinInFlight.current = true;
    setCheckinBusy(true);
    try {
      const result = await api.checkIn(token);
      setCheckIn(result.state);
      notify('Check-in recorded', `You earned ${result.awarded} ${result.awarded === 1 ? 'point' : 'points'}.`);
      void refreshAccount();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        try { setCheckIn(await api.checkInState(token)); }
        catch (refreshError) { notify('Could not refresh your check-in', errorMessage(refreshError)); return; }
      }
      notify('Check-in unavailable', errorMessage(error));
    } finally {
      checkinInFlight.current = false;
      setCheckinBusy(false);
    }
  };

  const refreshAccount = async () => {
    if (!token) return;
    try {
      setAccount(await api.account(token));
      setCheckIn(await api.checkInState(token));
    }
    catch (error) { notify('Could not refresh account', errorMessage(error)); }
  };

  const startScan = async () => {
    try {
      const permission = cameraPermission?.granted ? cameraPermission : await requestCameraPermission();
      if (!permission.granted) {
        notify('Camera permission required', 'Allow camera access in your device settings to scan a QR code.');
        return;
      }
      scanHandled.current = false;
      setScanning(true);
    } catch (error) {
      notify('Camera unavailable', errorMessage(error));
    }
  };

  const handleScan = async (qrPayload: string) => {
    if (!token || scanHandled.current) return;
    scanHandled.current = true;
    setScanning(false);
    setScanBusy(true);
    try {
      const result = await api.claimSale(token, qrPayload);
      notify('Purchase verified', `Your purchase at ${result.storeName} is confirmed. Your points will show in a moment.`);
      // Points post once the fraud check has run, usually within seconds.
      setTimeout(() => { void refreshAccount(); }, 4000);
    } catch (error) {
      notify('Could not confirm purchase', `${errorMessage(error)} Refresh your points and history before retrying.`);
    } finally {
      setScanBusy(false);
    }
  };

  const submitLogin = async () => {
    if (authBusy) return;
    setAuthBusy(true);
    try {
      if (!codeRequested) {
        await api.sendCode(loginPhone);
        setCodeRequested(true);
        notify('Code requested', 'Enter your verification code.');
      } else {
        const result = await api.signIn(loginPhone, loginCode);
        await session.set(SESSION_STORAGE_KEY, JSON.stringify(result.session));
        setToken(result.session);
        setAccount(result.account);
        setLoginCode('');
      }
    } catch (error) {
      notify('Sign-in unavailable', errorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    if (!token || authBusy) return;
    setAuthBusy(true);
    try {
      try { await api.signOut(token); }
      catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error; }
      await session.remove(SESSION_STORAGE_KEY);
      setToken(null);
      setAccount(null);
      setHistory([]);
      setProducts([]);
      setShoppingList(null);
      setNotifications([]);
      setCheckIn(null);
      setUnread(0);
      setLoginCode('');
      setCodeRequested(false);
      setTab('Home');
      setScreen('main');
    } catch (error) {
      notify('Could not sign out', errorMessage(error));
    } finally {
      setAuthBusy(false);
    }
  };

  const openProviderPicker = () => {
    const providers = rewardType === 'Electricity'
      ? ['AEDC', 'Eko Electricity', 'Ikeja Electric', 'IBEDC', 'JED', 'KEDCO', 'KAEDCO', 'PHED']
      : ['MTN', 'Airtel', 'Glo', '9Mobile'];

    setRedemptionModal({ type: 'provider', providers });
  };

  const doRedeem = () => {
    const value = Number(amount);

    if (!Number.isFinite(value) || value <= 0) {
      setRedemptionModal({
        type: 'notice',
        title: 'Invalid amount',
        message: 'Enter a valid redemption amount greater than zero.',
      });
      return;
    }

    if (!network.trim()) {
      setRedemptionModal({
        type: 'notice',
        title: 'Select a provider',
        message: 'Choose the mobile network or electricity distribution company for this redemption.',
      });
      return;
    }

    if (rewardType === 'Electricity' && !/^\d{6,20}$/.test(meterNumber)) {
      setRedemptionModal({
        type: 'notice',
        title: 'Check meter number',
        message: 'Enter a valid meter number containing 6 to 20 digits.',
      });
      return;
    }

    if (rewardType !== 'Electricity' && !/^0[789]\d{9}$/.test(phone)) {
      setRedemptionModal({
        type: 'notice',
        title: 'Check mobile number',
        message: 'Enter a valid 11-digit Nigerian mobile number.',
      });
      return;
    }

    if (pointsCost > points) {
      setRedemptionModal({
        type: 'notice',
        title: 'Insufficient points',
        message: 'Your available points balance is not enough for this redemption.',
      });
      return;
    }

    setRedemptionModal({
      type: 'preview',
      rewardType,
      network,
      amount: value,
      pointsCost,
    });
  };
  if (sessionLoading || sessionError || !token || !account) {
    return (
      <SafeAreaView style={s.safe}>
        <ScrollView contentContainerStyle={s.scrollContent} keyboardShouldPersistTaps="handled">
          <Text style={s.sectionTitle}>Welcome to Chappi</Text>
          {sessionLoading ? <Text style={s.pageIntro}>Loading your account...</Text> : sessionError ? (
            <>
              <Text style={s.pageIntro}>{sessionError}</Text>
              <AppButton title="Try again" onPress={() => setSessionAttempt(value => value + 1)} />
            </>
          ) : (
            <>
              <Text style={s.pageIntro}>Sign in with your Nigerian mobile number.</Text>
              {TEST_VERSION && <Text style={[s.smallMuted,{marginBottom:10,color:BLUE}]}>Test version with sample data. Sign in with 08030000002 and code 246810.</Text>}
              <Text style={s.fieldLabel}>Mobile number</Text>
              <TextInput style={s.inputField} placeholder="08012345678" keyboardType="phone-pad" value={loginPhone} onChangeText={value => { setLoginPhone(value); setCodeRequested(false); setLoginCode(''); }} />
              {codeRequested && <>
                <Text style={s.fieldLabel}>Verification code</Text>
                <TextInput style={s.inputField} placeholder="Six-digit code" keyboardType="number-pad" value={loginCode} onChangeText={setLoginCode} maxLength={6} />
              </>}
              <AppButton title={authBusy ? 'Please wait...' : codeRequested ? 'Sign in' : 'Request code'} onPress={submitLogin} disabled={authBusy} />
              {codeRequested && <TouchableOpacity onPress={() => setCodeRequested(false)}><Text style={s.link}>Request another code</Text></TouchableOpacity>}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    );
  }

  const topBar = <LinearGradient colors={['#2864F5','#3979F5']} start={{x:0,y:0}} end={{x:1,y:1}} style={s.topBar}>
    <View style={s.greetingRow}><View><Text style={s.greeting}>Welcome to Chappi</Text><Text style={s.greetingSub}>Your loyalty, in one place</Text></View><TouchableOpacity accessibilityLabel="Notifications" onPress={()=>setScreen('notifications')} style={s.bell}><Bell size={20} color="white"/>{unread > 0 && <View style={s.dot}/>}</TouchableOpacity></View>
    <TouchableOpacity style={s.pointsStrip} onPress={()=>setScreen('history')}><View style={s.pointsLeft}><TicketPercent size={15} color="#FFD43B" /><Text style={s.pointsLabel}>Points balance</Text><ChevronRight size={13} color="white"/></View><Text style={s.pointsValue}>{points.toLocaleString('en-NG')}</Text><View style={s.historyLink}><History size={14} color="white"/><Text style={s.historyText}>History</Text><ChevronRight size={13} color="white"/></View></TouchableOpacity>
  </LinearGradient>;

  const home = (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={s.scrollContent}
    >
      {update ? (
        <TouchableOpacity accessibilityRole="link" onPress={() => void Linking.openURL(update.url)}>
          <Card>
            <Text style={s.cardTitle}>A new version of Chappi is ready</Text>
            <Text style={s.smallMuted}>Tap to download version {update.version}.</Text>
          </Card>
        </TouchableOpacity>
      ) : null}
      <View style={s.sectionHead}>
        <View>
          <Text style={s.sectionTitle}>Explore Chappi</Text>
          <Text style={s.sectionSubtitle}>Stores, campaigns and rewards</Text>
        </View>
        <TouchableOpacity onPress={() => setScreen('missions')}>
          <Text style={s.link}>View all</Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 12, paddingBottom: 5 }}
      >
        {[
          ...(isOn('missions') ? [{
            name: 'Missions & offers',
            description: 'Campaigns coming soon',
            points: 'Explore',
            icon: Clock3,
          }] : []),
          {
            name: 'Shop at Chappi',
            description: 'Explore participating stores',
            points: 'Earn points',
            icon: ShoppingBasket,
          },
          {
            name: 'Redeem rewards',
            description: 'Explore available reward types',
            points: 'Explore',
            icon: TicketPercent,
          },
        ].map((item) => {
          const Icon = item.icon;

          return (
            <TouchableOpacity
              key={item.name}
              activeOpacity={0.85}
              onPress={() => item.name === 'Shop at Chappi' ? openTab('Stores') : item.name === 'Redeem rewards' ? openTab('Redeem') : setScreen('missions')}
              style={s.missionCard}
            >
              <View style={s.missionIcon}>
                <Icon size={25} color={BLUE} />
              </View>
              <Text style={s.missionName}>{item.name}</Text>
              <Text style={s.missionDescription}>
                {item.description}
              </Text>
              <View style={s.missionFooter}>
                <Text style={s.missionPoints}>{item.points}</Text>
                <ChevronRight size={15} color={BLUE} />
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={s.card}>
        <View style={s.shoppingRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardTitle}>Daily check-in</Text>
            <Text style={s.smallMuted}>
              Earn 1 point every day you check in. From your 11th day in a row, earn 2 points a day.
            </Text>
          </View>
          <View style={s.storeIcon}>
            <Flame size={22} color={BLUE} />
          </View>
        </View>

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 16, marginBottom: 10 }}>
          <Text style={s.smallMuted}>Consecutive check-ins</Text>
          <Text style={{ fontSize: 11, color: BLUE, fontWeight: '700' }}>{currentStreak > 10 ? `Day ${currentStreak}, 2 points a day` : `Day ${streakDay} of 10`}</Text>
        </View>

        <View style={{ flexDirection: 'row', gap: 5 }}>
          {Array.from({ length: 10 }, (_, index) => (
            <View key={index} style={{
              flex: 1,
              height: 6,
              borderRadius: 4,
              backgroundColor: index < streakDay ? BLUE : '#E8EDF7',
            }} />
          ))}
        </View>

        <AppButton
          title={checkinBusy ? 'Checking in...' : hasCheckedInToday ? 'Checked in today' : `Check in and earn ${checkIn?.todayPoints ?? 1} ${(checkIn?.todayPoints ?? 1) === 1 ? 'point' : 'points'}`}
          onPress={handleCheckIn}
          disabled={checkinBusy || hasCheckedInToday}
        />
        <Text style={s.smallMutedCenter}>
          {hasCheckedInToday
            ? 'Your next check-in is available tomorrow.'
            : 'Your streak resets if you miss a day. Days are based on Lagos time.'}
        </Text>
        <TouchableOpacity onPress={refreshAccount}><Text style={[s.link, {textAlign:'center', marginTop:8}]}>Refresh points and check-in status</Text></TouchableOpacity>
      </View>
<View style={[s.sectionHead, { marginTop: 25 }]}>
        <Text style={s.sectionTitle}>Shopping list</Text>
        <TouchableOpacity onPress={() => setScreen('shopping')}>
          <Text style={s.link}>Manage</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        activeOpacity={0.85}
        onPress={() => setScreen('shopping')}
      >
        <Card>
          <View style={s.shoppingRow}>
            <View style={s.shoppingIcon}>
              <ShoppingBasket size={23} color={BLUE} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>Your shopping list</Text>
              <Text style={s.smallMuted}>Plan your purchases with the Chappi catalogue</Text>
            </View>
            <ChevronRight size={19} color={MUTED} />
          </View>
        </Card>
      </TouchableOpacity>

      <View style={[s.sectionHead, { marginTop: 25 }]}>
        <Text style={s.sectionTitle}>Recent activity</Text>
        <TouchableOpacity onPress={() => setScreen('history')}>
          <Text style={s.link}>View all</Text>
        </TouchableOpacity>
      </View>

      <Card>
        <View style={s.shoppingRow}>
          <View style={{ flex: 1 }}>
            <Text style={s.cardTitle}>View your points activity</Text>
            <Text style={s.smallMuted}>
              Your recorded points transactions are available in your history.
            </Text>
          </View>
          <History size={21} color={BLUE} />
        </View>
      </Card>
    </ScrollView>
  );

  const stores = (
    <ScrollView contentContainerStyle={s.scrollContent}>
      <Text style={s.pageIntro}>
        Shop, earn points and discover offers at participating stores.
      </Text>
      {storesLoading ? <Text style={s.smallMuted}>Loading stores...</Text> : storesError ? <Text style={s.smallMuted}>{storesError}</Text> : storesList.length === 0 ? <Text style={s.smallMuted}>No participating stores are configured yet.</Text> : storesList.map(store => <TouchableOpacity
        key={store.id}
        onPress={() => { setActiveStore(store); setScreen('storeDetail'); }}
      >
        <Card>
          <View style={s.storeRow}>
            <View style={s.storeIcon}>
              <Store color={BLUE} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>{store.name}</Text>
              <Text style={s.smallMuted}>{[store.area, store.landmark].filter(Boolean).join(', ') || 'Chappi shop'}{store.distanceM !== null ? `, ${store.distanceM < 1000 ? `${store.distanceM} m` : `${(store.distanceM / 1000).toFixed(1)} km`} away` : ''}</Text>
              <Text style={s.storeStatus}>Earn points on eligible purchases</Text>
            </View>
            <ChevronRight color={MUTED} />
          </View>
        </Card>
      </TouchableOpacity>)}
    </ScrollView>
  );

  const scan = (
    <ScrollView contentContainerStyle={s.scanContent}>
      {scanning ? <>
        <CameraView
          style={{width:'100%', height:320, borderRadius:16, overflow:'hidden'}}
          facing="back"
          barcodeScannerSettings={{barcodeTypes:['qr']}}
          onBarcodeScanned={({data}) => { void handleScan(data); }}
          onMountError={event => {
            setScanning(false);
            notify('Camera unavailable', event.message);
          }}
        />
        <AppButton title="Cancel scan" onPress={() => setScanning(false)} />
      </> : <>
      <View style={s.scanFrame}>
        <ScanLine size={64} color="#A5B0C3" />
        <Text style={s.scanTitle}>Scan your purchase QR</Text>
        <Text style={s.smallMuted}>
          Ask the cashier for your Chappi purchase QR code, then scan it to earn points.
        </Text>
      </View>
      <AppButton
        title={scanBusy ? 'Verifying purchase...' : 'Open QR scanner'}
        onPress={startScan}
        disabled={scanBusy}
      />
      </>}
      <Text style={[s.smallMuted, { textAlign: 'center', marginTop: 14 }]}>
        Only scan a Chappi QR generated for your completed purchase.
      </Text>
    </ScrollView>
  );

  const redeem = (
    <ScrollView
      contentContainerStyle={s.scrollContent}
      keyboardShouldPersistTaps="handled"
    >
      <View style={s.rewardTypes}>
        {(['Airtime', 'Data', 'Electricity'] as RewardType[]).map((r, i) => (
          <TouchableOpacity
            key={r}
            onPress={() => {
              setRewardType(r);
              setNetwork('');
            }}
            style={[s.rewardType, rewardType === r && s.rewardTypeActive]}
          >
            {i === 0 ? (
              <Phone size={20} color={rewardType === r ? 'white' : BLUE} />
            ) : i === 1 ? (
              <Globe size={20} color={rewardType === r ? 'white' : BLUE} />
            ) : (
              <Zap size={20} color={rewardType === r ? 'white' : BLUE} />
            )}
            <Text style={[s.rewardTypeText, rewardType === r && { color: 'white' }]}>
              {r}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={s.fieldLabel}>
        {rewardType === 'Electricity' ? 'Choose Distribution Company' : 'Choose Network'}
      </Text>
      <TouchableOpacity
        style={s.selectField}
        onPress={openProviderPicker}
      >
        <Text style={s.inputText}>{network || 'Select provider'}</Text>
        <ChevronRight color={MUTED} />
      </TouchableOpacity>

      {rewardType === 'Electricity' ? (
        <>
          <Text style={s.fieldLabel}>Meter Number</Text>
          <TextInput
            style={s.inputField}
            placeholder="Enter meter number"
            keyboardType="number-pad"
            value={meterNumber}
            onChangeText={setMeterNumber}
          />
        </>
      ) : (
        <>
          <Text style={s.fieldLabel}>Mobile Number</Text>
          <TextInput
            style={s.inputField}
            placeholder="08012345678"
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
          />
        </>
      )}

      <Text style={s.fieldLabel}>Amount (₦)</Text>
      <TextInput
        style={s.inputField}
        placeholder="e.g. 500"
        keyboardType="number-pad"
        value={amount}
        onChangeText={setAmount}
      />

      <Text style={s.converted}>
        Points required: {pointsCost.toLocaleString('en-NG')} pts
      </Text>

      <AppButton
        title="Redeem Now"
        onPress={doRedeem}
        disabled={pointsCost > points || Number(amount) <= 0}
      />
      <Text style={s.smallMutedCenter}>
        {POINT_VALUE_TEXT}
        No points are deducted until a live redemption service is connected.
      </Text>
    </ScrollView>
  );
  const profile = (
    <ScrollView contentContainerStyle={s.scrollContent}>
      <View style={s.profileIntro}>
        <View style={s.avatar}>
          <UserRound size={34} color={BLUE} />
        </View>
        <Text style={s.profileName}>Chappi member</Text>
        <Text style={s.smallMuted}>{account.phone}</Text>
      </View>

      <Text style={s.sectionTitle}>Account and support</Text>
      {[
        {title:'Security',icon:Shield,action:()=>setScreen('security'),placeholder:true},
        {title:'FAQs',icon:CircleHelp,action:()=>setScreen('faqs'),placeholder:false},
        {title:'Support',icon:Phone,action:()=>setScreen('support'),placeholder:true},
        {title:'Privacy Policy',icon:FileText,action:()=>setScreen('privacy'),placeholder:true},
        {title:'Terms of Use',icon:FileText,action:()=>setScreen('terms'),placeholder:true}
      ].filter(item=>!item.placeholder||isOn('placeholderPages')).map(item=>(
        <TouchableOpacity key={item.title} onPress={item.action}>
          <Card style={s.profileItem}>
            <item.icon color={BLUE} size={18}/>
            <Text style={s.profileItemText}>{item.title}</Text>
            <ChevronRight color={BLUE}/>
          </Card>
        </TouchableOpacity>
      ))}

      <Text style={s.version}>Chappi | Version 1.0.0</Text>
      <AppButton title={authBusy ? 'Signing out...' : 'Sign out'} onPress={signOut} disabled={authBusy} />
    </ScrollView>
  );
  const secondary = () => {
    if(screen==='history') return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Points History" onBack={back}/>
        <Card>
          <Text style={s.smallMuted}>Points balance</Text>
          <Text style={s.balanceLarge}>{points.toLocaleString('en-NG')} pts</Text>
        </Card>
        {historyLoading ? <Text style={s.pageIntro}>Loading history...</Text> : historyError ? <Text style={s.pageIntro}>{historyError}</Text> : history.length ? history.map(entry => (
          <Card key={entry.id} style={s.historyItem}>
            <View style={{flex:1}}>
              <Text style={s.cardTitle}>{entry.description}</Text>
              <Text style={s.smallMuted}>{new Date(entry.createdAt).toLocaleString('en-NG')}</Text>
            </View>
            <Text style={s.cardTitle}>{entry.points > 0 ? '+' : ''}{entry.points.toLocaleString('en-NG')} pts</Text>
          </Card>
        )) : <View style={{alignItems:'center',paddingVertical:36,paddingHorizontal:20}}>
          <View style={{width:64,height:64,borderRadius:32,backgroundColor:PALE,alignItems:'center',justifyContent:'center',marginBottom:16}}>
            <History size={28} color={BLUE}/>
          </View>
          <Text style={s.cardTitle}>No transaction history yet</Text>
          <Text style={[s.smallMuted,{textAlign:'center',marginTop:8}]}>
            Verified purchases, points earned, rewards redeemed and adjustments will appear here.
          </Text>
        </View>}
      </ScrollView>
    );
    if(screen==='missions' && isOn('missions')) return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Missions and Offers" onBack={back}/>
        <Text style={s.pageIntro}>Discover activities and promotional campaigns that can earn you Chappi points.</Text>

        <Card>
          <View style={{flexDirection:'row',alignItems:'center',gap:12,marginBottom:10}}>
            <View style={{width:42,height:42,borderRadius:21,backgroundColor:PALE,alignItems:'center',justifyContent:'center'}}>
              <Flame size={21} color={BLUE}/>
            </View>
            <View style={{flex:1}}>
              <Text style={s.cardTitle}>Campaigns coming soon</Text>
              <Text style={s.smallMuted}>No active campaigns are currently published.</Text>
            </View>
          </View>
          <Text style={s.smallMuted}>When offers become available, you will see the qualifying activity, participating merchant, campaign period and points reward here.</Text>
        </Card>

        <Text style={s.sectionTitle}>How missions work</Text>
        {[
          {title:'Discover an offer',description:'Review the eligibility rules, participating products or stores, and campaign dates.'},
          {title:'Complete the activity',description:'Make an eligible purchase or complete the stated action.'},
          {title:'Get verified',description:'Chappi verifies the activity before awarding any applicable points.'}
        ].map((item,index)=>(
          <Card key={item.title} style={s.historyItem}>
            <View style={{width:30,height:30,borderRadius:15,backgroundColor:PALE,alignItems:'center',justifyContent:'center'}}>
              <Text style={{color:BLUE,fontWeight:'700'}}>{index+1}</Text>
            </View>
            <View style={{flex:1}}>
              <Text style={s.cardTitle}>{item.title}</Text>
              <Text style={s.smallMuted}>{item.description}</Text>
            </View>
          </Card>
        ))}
      </ScrollView>
    );
    if(screen==='shopping') return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Shopping List" onBack={back}/>

        <Text style={s.pageIntro}>
          Plan your shopping. Prices are the lowest at Chappi shops today.
        </Text>

        {shoppingLoading ? <Text style={s.smallMuted}>Loading catalogue...</Text> : shoppingError ? <Text style={s.smallMuted}>{shoppingError}</Text> : <>
        <TextInput
          style={[s.inputField,{marginTop:12}]}
          placeholder="Search products, for example rice or malt"
          value={productQuery}
          onChangeText={setProductQuery}
          onSubmitEditing={searchProducts}
          returnKeyType="search"
          accessibilityLabel="Search products"
        />
        <AppButton title={productsBusy ? 'Searching...' : 'Search'} onPress={searchProducts} disabled={productsBusy || !productQuery.trim()}/>
        {products.map(product => {
          const quantity = shoppingList?.items.find(entry => entry.id === product.id)?.quantity ?? 0;
          return <Card key={product.id} style={s.shoppingRow}>
            <View style={{flex:1}}><Text style={s.cardTitle}>{product.name}</Text></View>
            <TouchableOpacity accessibilityLabel={`Add one ${product.name}`} disabled={shoppingBusy} onPress={() => updateShoppingItem(product.id, quantity + 1)} style={{padding:10, opacity:shoppingBusy ? 0.4 : 1}}>
              <Plus size={18} color={BLUE}/>
            </TouchableOpacity>
          </Card>;
        })}
        <Text style={[s.cardTitle,{marginTop:8}]}>Your list</Text>
        {!shoppingList?.items.length && <Text style={s.smallMuted}>Your list is empty. Search for a product to add it.</Text>}
        {shoppingList?.items.filter(item => item.available).map(item => <Card key={item.id} style={s.shoppingRow}>
            <View style={{flex:1}}>
              <Text style={s.cardTitle}>{item.name}</Text>
              <Text style={s.smallMuted}>From {money(item.priceKobo / 100)}</Text>
            </View>
            <TouchableOpacity accessibilityLabel={`Remove one ${item.name}`} disabled={shoppingBusy} onPress={() => updateShoppingItem(item.id, item.quantity - 1)} style={{padding:10, opacity:shoppingBusy ? 0.4 : 1}}>
              <Minus size={18} color={BLUE}/>
            </TouchableOpacity>
            <Text style={s.cardTitle}>{item.quantity}</Text>
            <TouchableOpacity accessibilityLabel={`Add one ${item.name}`} disabled={shoppingBusy} onPress={() => updateShoppingItem(item.id, item.quantity + 1)} style={{padding:10, opacity:shoppingBusy ? 0.4 : 1}}>
              <Plus size={18} color={BLUE}/>
            </TouchableOpacity>
          </Card>)}
        {shoppingList?.items.filter(item => !item.available).map(item => <Card key={item.id} style={s.shoppingRow}>
          <View style={{flex:1}}><Text style={s.cardTitle}>{item.name}</Text><Text style={s.smallMuted}>Not stocked nearby, quantity {item.quantity}</Text></View>
          <TouchableOpacity disabled={shoppingBusy} onPress={() => updateShoppingItem(item.id, 0)}><Text style={s.link}>Remove</Text></TouchableOpacity>
        </Card>)}
        <Card>
          <Text style={s.cardTitle}>Basket estimate</Text>
          <View style={{flexDirection:'row',justifyContent:'space-between',marginTop:16}}>
            <Text style={s.smallMuted}>Estimated cost</Text>
            <Text style={s.cardTitle}>{shoppingList?.estimate ? money(shoppingList.estimate.totalKobo / 100) : 'Unavailable'}</Text>
          </View>
          <View style={{flexDirection:'row',justifyContent:'space-between',marginTop:12}}>
            <Text style={s.smallMuted}>Points to earn</Text>
            <Text style={s.cardTitle}>{shoppingList?.estimate ? shoppingList.estimate.points.toLocaleString('en-NG') : 'Unavailable'}</Text>
          </View>
          <Text style={[s.smallMuted,{marginTop:12,lineHeight:18}]}>
            Based on today's lowest shop prices. The shop confirms prices and points when you pay.
          </Text>
        </Card>
        </>}
        <AppButton title="Refresh prices" onPress={() => setShoppingAttempt(value => value + 1)} disabled={shoppingLoading || shoppingBusy}/>
      </ScrollView>
    );    if(screen==='notifications') return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Notifications" onBack={back}/>

        <View style={{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:12}}>
          <Text style={s.smallMuted}>{unread} unread</Text>
          <TouchableOpacity onPress={markNotificationsRead} disabled={notificationsBusy || unread === 0}>
            <Text style={{color:BLUE,fontWeight:'600'}}>Mark all as read</Text>
          </TouchableOpacity>
        </View>
        {notificationsLoading ? <Text style={s.smallMuted}>Loading notifications...</Text> : notificationsError ? <>
          <Text style={s.smallMuted}>{notificationsError}</Text>
          <AppButton title="Try again" onPress={() => setNotificationsAttempt(value => value + 1)}/>
        </> : notifications.length === 0 ? <Text style={s.smallMuted}>No notifications yet.</Text> : notifications.map(notification => <Card key={notification.id} style={{marginBottom:10}}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={{width:38,height:38,borderRadius:19,backgroundColor:PALE,alignItems:'center',justifyContent:'center'}}>
              <Bell size={19} color={BLUE}/>
            </View>
            <View style={{flex:1}}>
              <Text style={s.cardTitle}>{notification.title}</Text>
              <Text style={s.smallMuted}>{notification.message}</Text>
              <Text style={[s.smallMuted,{marginTop:6}]}>{new Date(notification.createdAt).toLocaleString('en-NG')}</Text>
            </View>
            {!notification.read && <View style={{width:8,height:8,borderRadius:4,backgroundColor:BLUE}}/>}
          </View>
        </Card>)}
      </ScrollView>
    );
    if(screen==='storeDetail') return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Store details" onBack={back}/>
        <View style={s.storeHero}>
          <Store size={48} color={BLUE}/>
        </View>
        <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:18}}>
          <Text style={s.sectionTitle}>{activeStore?.name}</Text>
          <Text style={{color:MUTED,fontSize:12,fontWeight:'600'}}>Participating merchant</Text>
        </View>
        <Text style={s.pageIntro}>
          Shop at {activeStore?.name} and ask for a Chappi QR after a completed eligible purchase.
        </Text>
        <Card>
          <Text style={s.cardTitle}>How to earn points</Text>
          {[
            'Shop for eligible products.',
            'Complete payment at checkout.',
            'Obtain a transaction-specific Chappi QR code from the merchant checkout.',
            'Scan the transaction QR code in the Chappi app.',
            'Points will be credited after successful transaction verification.'
          ].map((item,index)=>(
            <View key={item} style={{flexDirection:'row',alignItems:'center',gap:12,marginTop:14}}>
              <View style={{width:28,height:28,borderRadius:14,backgroundColor:PALE,alignItems:'center',justifyContent:'center'}}>
                <Text style={{color:BLUE,fontWeight:'700'}}>{index+1}</Text>
              </View>
              <Text style={[s.smallMuted,{flex:1}]}>{item}</Text>
            </View>
          ))}
        </Card>
        <Card>
          <Text style={s.cardTitle}>Points eligibility</Text>
          <Text style={s.smallMuted}>
            Each store sets its own points rate. A purchase QR expires after 15 minutes and can be claimed once.
          </Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Store information</Text>
          <Text style={s.smallMuted}>Address, opening hours and contact details have not yet been configured.</Text>
        </Card>
        <AppButton title="Back to stores" onPress={()=>{setScreen('main');setTab('Stores')}}/>
      </ScrollView>
    );

    if(screen==='security' && isOn('placeholderPages')) return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Security" onBack={back}/>
        <Card>
          <Text style={s.cardTitle}>Account protection</Text>
          <Text style={s.smallMuted}>Phone sign-in is available when verification is configured. PIN management is not connected in this app build.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>PIN and verification</Text>
          <Text style={s.smallMuted}>PIN setup, PIN changes and account recovery will be made available when the authentication service is integrated.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Keep your account safe</Text>
          <Text style={s.smallMuted}>Never share your password, verification code or transaction PIN with another person. Chappi support should never ask you to disclose these credentials.</Text>
        </Card>
      </ScrollView>
    );

    if(screen==='faqs') return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="FAQs" onBack={back}/>
        {[
          {q:'What are Chappi points?',a:'Chappi points are loyalty rewards earned through eligible activities and purchases at participating merchants.'},
          {q:'How do I earn points?',a:'Scan a transaction-specific Chappi QR from a participating checkout. Purchase points are awarded after verification.'},
          {q:'Why have my points not appeared?',a:'Refresh your balance and check points history. Only a valid, unclaimed purchase QR from a participating checkout can be verified. Support contact details will be published when available.'},
          {q:'Where can I use my points?',a:'The app currently displays airtime, data and electricity as redemption categories. Live redemption is not yet connected.'},
          {q:'How much are my points worth?',a:`${POINT_VALUE_TEXT} Redemption is not yet available; applicable conditions will be governed by the published rewards programme terms.`},
          {q:'Do points expire?',a:'Point expiry rules have not yet been published. Check the official programme terms when they become available.'}
        ].map(item=>(
          <Card key={item.q}>
            <Text style={s.cardTitle}>{item.q}</Text>
            <Text style={s.smallMuted}>{item.a}</Text>
          </Card>
        ))}
      </ScrollView>
    );

    if(screen==='support' && isOn('placeholderPages')) return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Support" onBack={back}/>
        <Card>
          <Text style={s.cardTitle}>How can we help?</Text>
          <Text style={s.smallMuted}>For help with your account, missing points, purchases or rewards, use the official Chappi support channel once it is published.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Before contacting support</Text>
          <Text style={s.smallMuted}>Keep your purchase receipt and transaction reference available when reporting a missing points credit. Never send your password, verification code or PIN.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Support channel</Text>
          <Text style={s.smallMuted}>Contact details have not yet been configured in this app build.</Text>
        </Card>
      </ScrollView>
    );

    if(screen==='privacy' && isOn('placeholderPages')) return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Privacy Policy" onBack={back}/>
        <Card>
          <Text style={s.cardTitle}>Privacy policy pending publication</Text>
          <Text style={s.smallMuted}>The approved Chappi Privacy Policy will be published here before public launch. This screen is not a substitute for the final policy.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Information the policy must explain</Text>
          <Text style={s.smallMuted}>The final policy will describe the personal information Chappi collects, why it is used, how purchase and loyalty records are processed, which service providers may process information, how long information is retained, and how users can exercise their privacy rights.</Text>
        </Card>
      </ScrollView>
    );

    if(screen==='terms' && isOn('placeholderPages')) return (
      <ScrollView contentContainerStyle={s.scrollContent}>
        <Header title="Terms of Use" onBack={back}/>
        <Card>
          <Text style={s.cardTitle}>Terms pending publication</Text>
          <Text style={s.smallMuted}>The approved Chappi Terms of Use will be published here before public launch. This screen does not constitute the final terms governing membership or rewards.</Text>
        </Card>
        <Card>
          <Text style={s.cardTitle}>Programme rules to be published</Text>
          <Text style={s.smallMuted}>The final terms will explain membership, eligible purchases, points calculation, verification, redemption rates, reward availability, expiry, reversals, misuse and programme changes.</Text>
        </Card>
      </ScrollView>
    );
  };

  const mainContent = tab==='Home'?home:tab==='Stores'?stores:tab==='Scan'?scan:tab==='Redeem'?redeem:profile;
  return <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={s.safe}><StatusBar barStyle={screen === 'main' ? 'light-content' : 'dark-content'} />{screen==='main'?<><View>{topBar}</View><View style={s.content}>{mainContent}</View><View style={s.nav}>{([{name:'Home',icon:Home},{name:'Stores',icon:Store},{name:'Scan',icon:ScanLine},{name:'Redeem',icon:Gift},{name:'Profile',icon:UserRound}] as const).map(({name,icon:Icon})=><TouchableOpacity key={name} onPress={()=>openTab(name)} style={s.navItem}><View style={[s.navIcon,name==='Scan'&&s.scanNavIcon]}><Icon size={name==='Scan'?24:19} color={name==='Scan'?'white':(tab===name?BLUE:'#9AA4B6')}/></View>{name!=='Scan'&&<Text style={[s.navLabel,tab===name&&{color:BLUE}]}>{name}</Text>}</TouchableOpacity>)}</View></>:<View style={{flex:1,backgroundColor:'#F8F9FC'}}>{secondary()}</View>}

    {redemptionModal && (
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          zIndex: 100,
          elevation: 20,
          backgroundColor: 'rgba(15, 27, 48, 0.48)',
          justifyContent: 'center',
          paddingHorizontal: 22,
          paddingVertical: 30,
        }}
      >
        <View
          style={{
            width: '100%',
            maxHeight: '85%',
            backgroundColor: 'white',
            borderRadius: 18,
            padding: 20,
            borderWidth: 1,
            borderColor: '#E8EDF5',
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: INK }}>
              {redemptionModal.type === 'provider'
                ? 'Choose provider'
                : redemptionModal.type === 'preview'
                  ? 'Review redemption'
                  : redemptionModal.title}
            </Text>
            <TouchableOpacity
              onPress={() => setRedemptionModal(null)}
              style={{ padding: 5 }}
              accessibilityLabel="Close"
            >
              <X size={20} color={MUTED} />
            </TouchableOpacity>
          </View>

          {redemptionModal.type === 'provider' ? (
            <>
              <Text style={{ fontSize: 11, color: MUTED, lineHeight: 17, marginBottom: 14 }}>
                Select the provider you want to use.
              </Text>
              <ScrollView
                style={{ maxHeight: 390 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {redemptionModal.providers.map(provider => (
                  <TouchableOpacity
                    key={provider}
                    onPress={() => {
                      setNetwork(provider);
                      setRedemptionModal(null);
                    }}
                    style={{
                      minHeight: 48,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      paddingHorizontal: 13,
                      marginBottom: 8,
                      borderRadius: 9,
                      backgroundColor: network === provider ? PALE : '#F7F8FB',
                      borderWidth: 1,
                      borderColor: network === provider ? BLUE : '#EDF0F5',
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: INK }}>
                      {provider}
                    </Text>
                    {network === provider && <Check size={17} color={BLUE} />}
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </>
          ) : redemptionModal.type === 'preview' ? (
            <>
              <Text style={{ fontSize: 11, color: MUTED, lineHeight: 17, marginBottom: 16 }}>
                Check the details below. This is a preview only. No transaction will be submitted.
              </Text>

              {[
                ['Reward', redemptionModal.rewardType],
                ['Provider', redemptionModal.network],
                ['Redemption value', money(redemptionModal.amount)],
                ['Points required', `${redemptionModal.pointsCost.toLocaleString('en-NG')} pts`],
              ].map(([label, value]) => (
                <View
                  key={label}
                  style={{
                    flexDirection: 'row',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    paddingVertical: 12,
                    borderBottomWidth: 1,
                    borderBottomColor: '#EDF0F5',
                  }}
                >
                  <Text style={{ fontSize: 11, color: MUTED }}>{label}</Text>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: INK }}>{value}</Text>
                </View>
              ))}

              <View style={{ backgroundColor: PALE, borderRadius: 9, padding: 12, marginTop: 16 }}>
                <Text style={{ fontSize: 11, color: BLUE, lineHeight: 17 }}>
                  Redemption services are not connected yet. No points have been deducted and no transaction has been made.
                </Text>
              </View>
            </>
          ) : (
            <Text style={{ fontSize: 12, color: MUTED, lineHeight: 19, marginBottom: 16 }}>
              {redemptionModal.message}
            </Text>
          )}

          {redemptionModal.type !== 'provider' && (
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={() => setRedemptionModal(null)}
              style={{
                height: 46,
                backgroundColor: BLUE,
                borderRadius: 9,
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 18,
              }}
            >
              <Text style={{ color: 'white', fontSize: 12, fontWeight: '700' }}>
                {redemptionModal.type === 'preview' ? 'Close preview' : 'Okay'}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    )}
  </SafeAreaView>;
}

const s=StyleSheet.create({
  sectionSubtitle: {
    fontSize: 10,
    color: MUTED,
    marginTop: 4,
  },
  missionIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: PALE,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  missionDescription: {
    fontSize: 10,
    color: MUTED,
    marginTop: 5,
    minHeight: 30,
    lineHeight: 15,
  },
  missionFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 'auto',
    paddingTop: 10,
  },
  shoppingIcon: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: PALE,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  safe:{flex:1,backgroundColor:'#F8F9FC'},
  topBar:{paddingHorizontal:22,paddingTop:12,paddingBottom:13},
  greetingRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:14},
  greeting:{color:'white',fontSize:17,fontWeight:'700'},
  greetingSub:{color:'#DDE7FF',fontSize:11,marginTop:3},
  bell:{padding:7},
  dot:{position:'absolute',right:5,top:5,width:6,height:6,borderRadius:3,backgroundColor:'#FFD44F'},
  pointsStrip:{height:38,borderRadius:9,backgroundColor:'rgba(255,255,255,.18)',flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:10},
  pointsLeft:{flexDirection:'row',alignItems:'center',gap:5},
  pointsLabel:{color:'white',fontSize:11,fontWeight:'600'},
  pointsValue:{color:'white',fontWeight:'800',fontSize:13},
  historyLink:{flexDirection:'row',alignItems:'center',gap:4},
  historyText:{color:'white',fontSize:10},
  content:{flex:1},
  scrollContent:{paddingHorizontal:20,paddingTop:18,paddingBottom:28},
  sectionHead:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',marginBottom:12},
  sectionTitle:{fontSize:16,fontWeight:'800',color:INK},
  link:{color:BLUE,fontSize:12,fontWeight:'600'},
  missionCard:{width:148,height:178,padding:10,flexDirection:'column',borderRadius:10,overflow:'hidden',backgroundColor:'white',borderWidth:1,borderColor:'#EEF1F6'},
  missionName:{fontSize:11,fontWeight:'700',color:INK,minHeight:28},
  missionPoints:{fontSize:10,color:BLUE,fontWeight:'700',padding:8},
  card:{backgroundColor:'white',borderRadius:12,padding:14,borderWidth:1,borderColor:'#EEF1F6',marginBottom:10},
  shoppingRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  cardTitle:{fontSize:13,fontWeight:'700',color:INK},
  smallMuted:{fontSize:11,color:MUTED,marginTop:4,lineHeight:16},
  nav:{height:66,backgroundColor:'white',borderTopWidth:1,borderTopColor:'#EDF0F5',flexDirection:'row',alignItems:'center',justifyContent:'space-around',paddingHorizontal:8},
  navItem:{flex:1,alignItems:'center',justifyContent:'center',gap:3},
  navIcon:{height:27,alignItems:'center',justifyContent:'center'},
  scanNavIcon:{width:48,height:48,borderRadius:24,backgroundColor:BLUE,marginTop:-26,elevation:5,shadowColor:BLUE,shadowOpacity:.25,shadowRadius:5},
  navLabel:{fontSize:9,color:'#9AA4B6'},
  pageIntro:{fontSize:12,color:MUTED,lineHeight:19,marginBottom:15},
  storeRow:{flexDirection:'row',alignItems:'center',gap:12},
  storeIcon:{width:46,height:46,borderRadius:12,backgroundColor:PALE,alignItems:'center',justifyContent:'center'},
  storeStatus:{fontSize:10,color:'#16A36A',marginTop:6,fontWeight:'600'},
  scanContent:{flex:1,padding:22,justifyContent:'center'},
  scanFrame:{backgroundColor:'white',borderRadius:15,borderWidth:1,borderColor:'#E7ECF5',height:330,alignItems:'center',justifyContent:'center',padding:28,marginBottom:22},
  scanTitle:{fontSize:16,fontWeight:'800',color:INK,marginTop:20,marginBottom:8},
  primaryButton:{backgroundColor:BLUE,borderRadius:8,height:48,alignItems:'center',justifyContent:'center',marginTop:12,elevation:2},
  primaryButtonText:{color:'white',fontSize:13,fontWeight:'700'},
  rewardTypes:{flexDirection:'row',backgroundColor:'white',borderRadius:10,padding:5,marginBottom:22,borderWidth:1,borderColor:'#EDF0F5'},
  rewardType:{flex:1,alignItems:'center',justifyContent:'center',gap:7,paddingVertical:12,borderRadius:8},
  rewardTypeActive:{backgroundColor:BLUE},
  rewardTypeText:{fontSize:10,color:BLUE,fontWeight:'600'},
  fieldLabel:{fontSize:11,color:BLUE,marginBottom:7,marginTop:12,fontWeight:'600'},
  selectField:{height:46,backgroundColor:'#F0F2F6',borderRadius:7,paddingHorizontal:13,flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  inputField:{height:46,backgroundColor:'#F0F2F6',borderRadius:7,paddingHorizontal:13,fontSize:12,color:INK,marginBottom:2},
  inputText:{fontSize:12,color:INK},
  converted:{textAlign:'center',fontSize:11,color:BLUE,marginVertical:17},
  smallMutedCenter:{fontSize:10,color:MUTED,textAlign:'center',marginTop:12,lineHeight:15},
  profileIntro:{alignItems:'center',paddingVertical:20},
  avatar:{width:70,height:70,borderRadius:35,backgroundColor:'#E7EEFF',alignItems:'center',justifyContent:'center',marginBottom:10},
  profileName:{fontSize:17,fontWeight:'800',color:INK},
  profileItem:{flexDirection:'row',alignItems:'center',gap:12,marginBottom:9},
  profileItemText:{flex:1,fontSize:12,color:BLUE,fontWeight:'600'},
  version:{fontSize:10,color:MUTED,textAlign:'center',marginTop:15},
  headerRow:{height:48,flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginBottom:15},
  backButton:{width:36,height:36,alignItems:'center',justifyContent:'center',backgroundColor:'white',borderRadius:18},
  headerTitle:{fontSize:16,fontWeight:'800',color:INK},
  balanceLarge:{fontSize:24,fontWeight:'800',color:BLUE,marginTop:6},
  historyItem:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  storeHero:{height:150,borderRadius:15,backgroundColor:'#EAF0FF',alignItems:'center',justifyContent:'center',marginBottom:18},
});


export default function App() {
  return (
    <SafeAreaProvider>
      {TEST_VERSION && (
        <View style={{ backgroundColor: '#FFF4D6', paddingVertical: 4 }}>
          <Text style={{ textAlign: 'center', fontSize: 11, fontWeight: '700', color: '#7A5600' }}>
            Test version, sample data only
          </Text>
        </View>
      )}
      <AppContent />
    </SafeAreaProvider>
  );
}
