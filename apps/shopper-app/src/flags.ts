// Switches for parts of the current app that must not reach a staging or public build: the
// unfunded daily check-in earning (rule 15; the funded check-in comes with U06 and T20), the
// Missions screen (until the first live campaign, T22) and the placeholder Security, Support,
// Privacy and Terms pages (until counsel's documents and the support desk, T20).
// Every flag is off. A development build may turn one on with EXPO_PUBLIC_FLAG_<NAME>=on, for
// testing only; a release build ignores the setting.
declare const process: { env: Record<string, string | undefined> };
declare const __DEV__: boolean;

export type Flag = 'checkInEarning' | 'missions' | 'placeholderPages';

// Expo replaces EXPO_PUBLIC_ variables only where they are written out in full, so each is read here.
const SET: Record<Flag, string | undefined> = {
  checkInEarning: process.env.EXPO_PUBLIC_FLAG_CHECK_IN_EARNING,
  missions: process.env.EXPO_PUBLIC_FLAG_MISSIONS,
  placeholderPages: process.env.EXPO_PUBLIC_FLAG_PLACEHOLDER_PAGES,
};

export function isOn(
  flag: Flag,
  set: Record<Flag, string | undefined> = SET,
  development: boolean = __DEV__,
): boolean {
  return development && set[flag] === 'on';
}
