// Hermes, the Android JavaScript engine, may not provide structuredClone. The in-app mock API
// clones its plain JSON sample data with it, so a JSON copy is enough here.
const global = globalThis as { structuredClone?: <T>(value: T) => T };
if (typeof global.structuredClone !== 'function') {
  global.structuredClone = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value)) as T;
}
