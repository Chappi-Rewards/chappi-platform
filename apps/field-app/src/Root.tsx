import { Lato_400Regular } from '@expo-google-fonts/lato/400Regular';
import { Lato_700Bold } from '@expo-google-fonts/lato/700Bold';
import { Lato_900Black } from '@expo-google-fonts/lato/900Black';
import { Poppins_700Bold } from '@expo-google-fonts/poppins/700Bold';
import { Poppins_800ExtraBold } from '@expo-google-fonts/poppins/800ExtraBold';
import { randomUUID } from 'expo-crypto';
import { useFonts } from 'expo-font';
import Storage from 'expo-sqlite/kv-store';
import { StatusBar } from 'expo-status-bar';
import { App, type AppConfig } from './App.js';
import { expoDevice } from './deviceExpo.js';

// API mode and address come from the environment: EXPO_PUBLIC_API_MODE is mock (the default,
// the whole API inside the app) or live, with EXPO_PUBLIC_API_URL for live.
const CONFIG: AppConfig = {
  mode: process.env.EXPO_PUBLIC_API_MODE,
  baseUrl: process.env.EXPO_PUBLIC_API_URL,
  newId: randomUUID,
  device: expoDevice,
  // Field work done offline stays in SQLite on the phone, across restarts.
  store: {
    get: (key) => Storage.getItem(key),
    set: (key, value) => Storage.setItem(key, value),
  },
};

export function Root() {
  // The family names match nativeFamily in mobile-core, so no weight falls back to a system font.
  const [loaded] = useFonts({
    Lato_400Regular,
    Lato_700Bold,
    Lato_900Black,
    Poppins_700Bold,
    Poppins_800ExtraBold,
  });
  if (!loaded) return null;
  return (
    <>
      <StatusBar style="dark" />
      <App config={CONFIG} />
    </>
  );
}
