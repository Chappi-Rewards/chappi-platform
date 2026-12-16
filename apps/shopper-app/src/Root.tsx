import { Lato_400Regular } from '@expo-google-fonts/lato/400Regular';
import { Lato_700Bold } from '@expo-google-fonts/lato/700Bold';
import { Lato_900Black } from '@expo-google-fonts/lato/900Black';
import { Poppins_700Bold } from '@expo-google-fonts/poppins/700Bold';
import { Poppins_800ExtraBold } from '@expo-google-fonts/poppins/800ExtraBold';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { App } from './App.js';

declare const process: { env: { EXPO_PUBLIC_TEST_SERVER?: string } };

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
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <App testVersion={process.env.EXPO_PUBLIC_TEST_SERVER === '1'} />
    </SafeAreaProvider>
  );
}
