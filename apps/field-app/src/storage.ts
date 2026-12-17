import Storage from 'expo-sqlite/kv-store';

// On the phone, saved work stays in SQLite across restarts.
export const deviceStore = {
  get: (key: string) => Storage.getItem(key),
  set: (key: string, value: string) => Storage.setItem(key, value),
};
