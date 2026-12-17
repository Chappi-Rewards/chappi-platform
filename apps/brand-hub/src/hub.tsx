'use client';
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { apiMode, createApi } from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/ui/src/index.js';
import { Desk } from './desk.js';
import { Session } from './session.js';

export interface HubConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
}

// NEXT_PUBLIC_API_MODE is mock (the default, the whole API inside the page) or live, with
// NEXT_PUBLIC_API_URL.
export const BROWSER_CONFIG: HubConfig = {
  mode: process.env.NEXT_PUBLIC_API_MODE,
  baseUrl: process.env.NEXT_PUBLIC_API_URL,
  newId: () => crypto.randomUUID(),
};

interface Hub {
  session: Session;
  desk: Desk;
  signedIn: boolean;
  changed: () => void;
}

const HubContext = createContext<Hub | null>(null);

export function HubProvider({ config, children }: { config: HubConfig; children: ReactNode }) {
  const translator = useMemo(() => new Translator(), []);
  const [version, setVersion] = useState(0);
  const services = useMemo(() => {
    const holder: { session?: Session } = {};
    const api = createApi({
      mode: apiMode(config.mode),
      baseUrl: config.baseUrl,
      token: () => holder.session?.token ?? null,
      newKey: config.newId,
    });
    holder.session = new Session(api, config.newId);
    return { session: holder.session, desk: new Desk(api, config.newId) };
  }, [config]);
  const value = useMemo(
    () => ({ ...services, signedIn: services.session.token !== null, changed: () => setVersion((v) => v + 1) }),
    [services, version],
  );
  return (
    <I18nProvider translator={translator}>
      <HubContext.Provider value={value}>{children}</HubContext.Provider>
    </I18nProvider>
  );
}

export function useHub(): Hub {
  const found = useContext(HubContext);
  if (!found) throw new Error('Wrap the Brand Hub in HubProvider');
  return found;
}
