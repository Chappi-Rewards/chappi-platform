'use client';
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiMode, createApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/ui/src/index.js';
import { Session } from './session.js';
import { CatalogueReview } from './catalogue.js';
import { FieldOps } from './fieldops.js';
import { Finance } from './finance.js';
import { FraudDesk } from './fraud.js';
import { People } from './people.js';
import { SupportDesk } from './support.js';

export interface ConsoleConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
}

// API mode and address from the environment: NEXT_PUBLIC_API_MODE is mock (the default, the
// whole API inside the page) or live, with NEXT_PUBLIC_API_URL.
export const BROWSER_CONFIG: ConsoleConfig = {
  mode: process.env.NEXT_PUBLIC_API_MODE,
  baseUrl: process.env.NEXT_PUBLIC_API_URL,
  newId: () => crypto.randomUUID(),
};

interface Console {
  session: Session;
  support: SupportDesk;
  people: People;
  fraud: FraudDesk;
  finance: Finance;
  catalogue: CatalogueReview;
  field: FieldOps;
  settings: () => Promise<components['schemas']['OpsSettings'] | null>;
  signedIn: boolean;
  // Re-renders the console after sign-in or sign-out.
  changed: () => void;
}

const ConsoleContext = createContext<Console | null>(null);

export function ConsoleProvider({
  config,
  children,
}: {
  config: ConsoleConfig;
  children: ReactNode;
}) {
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
    return {
      session: holder.session,
      support: new SupportDesk(api, config.newId),
      people: new People(api, config.newId),
      fraud: new FraudDesk(api, config.newId),
      finance: new Finance(api, config.newId),
      catalogue: new CatalogueReview(api, config.newId),
      field: new FieldOps(api, config.newId),
      settings: async () => (await api.GET('/v1/ops/settings')).data ?? null,
    };
  }, [config]);
  const value = useMemo(
    () => ({
      ...services,
      signedIn: services.session.token !== null,
      changed: () => setVersion((v) => v + 1),
    }),
    [services, version],
  );
  return (
    <I18nProvider translator={translator}>
      <ConsoleContext.Provider value={value}>
        {children}
      </ConsoleContext.Provider>
    </I18nProvider>
  );
}

export function useConsole(): Console {
  const found = useContext(ConsoleContext);
  if (!found) throw new Error('Wrap the console in ConsoleProvider');
  return found;
}
