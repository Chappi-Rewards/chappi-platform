import { Alert, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// The web app (iPhone users and anyone who prefers the browser) runs the same screens. React
// Native's Alert does nothing in a browser and SecureStore exists only on phones, so these two
// helpers pick the browser's own version there.

type Web = {
  alert?: (text: string) => void;
  localStorage?: {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
};

function web(): Web {
  return globalThis as unknown as Web;
}

export function notify(
  title: string,
  message: string,
  os: string = Platform.OS,
): void {
  if (os === 'web') {
    web().alert?.(`${title}\n\n${message}`);
    return;
  }
  Alert.alert(title, message);
}

// The sign-in session. On a phone it lives in the device's secure storage; in the browser, in
// the site's own storage for chappi.store, which other sites cannot read.
export const session = {
  async get(key: string, os: string = Platform.OS): Promise<string | null> {
    if (os !== 'web') return SecureStore.getItemAsync(key);
    try {
      return web().localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  async set(
    key: string,
    value: string,
    os: string = Platform.OS,
  ): Promise<void> {
    if (os !== 'web') return SecureStore.setItemAsync(key, value);
    try {
      web().localStorage?.setItem(key, value);
    } catch {
      // Private browsing can refuse storage; the shopper stays signed in until the tab closes.
    }
  },
  async remove(key: string, os: string = Platform.OS): Promise<void> {
    if (os !== 'web') return SecureStore.deleteItemAsync(key);
    try {
      web().localStorage?.removeItem(key);
    } catch {
      // Nothing was stored.
    }
  },
};
