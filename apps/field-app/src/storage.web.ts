// In the browser test build, saved work stays in the browser's own storage.
export const deviceStore = {
  get: async (key: string): Promise<string | null> => {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set: async (key: string, value: string): Promise<void> => {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      // Storage can be full or blocked; the work stays in memory for this visit.
    }
  },
};
