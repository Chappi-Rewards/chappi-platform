'use client';
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { apiMode, createApi } from '../../../packages/contracts/src/client.js';
import { Translator } from '../../../packages/i18n/src/index.mjs';
import { I18nProvider } from '../../../packages/ui/src/index.js';
import { DistributorDesk } from './desk.js';
import { OrderDesk } from './orders.js';
import { Session } from './session.js';

export interface PortalConfig {
  mode?: string;
  baseUrl?: string;
  newId: () => string;
}

// NEXT_PUBLIC_API_MODE is mock (the default, the whole API inside the page) or live, with
// NEXT_PUBLIC_API_URL.
export const BROWSER_CONFIG: PortalConfig = {
  mode: process.env.NEXT_PUBLIC_API_MODE,
  baseUrl: process.env.NEXT_PUBLIC_API_URL,
  newId: () => crypto.randomUUID(),
};

interface Portal {
  session: Session;
  orders: OrderDesk;
  desk: DistributorDesk;
  signedIn: boolean;
  changed: () => void;
}

const PortalContext = createContext<Portal | null>(null);

export function PortalProvider({
  config,
  children,
}: {
  config: PortalConfig;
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
    const session = holder.session;
    return {
      session,
      orders: new OrderDesk(api, () => session.supplierId ?? '', config.newId),
      desk: new DistributorDesk(
        api,
        () => session.supplierId ?? '',
        config.newId,
      ),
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
      <PortalContext.Provider value={value}>{children}</PortalContext.Provider>
    </I18nProvider>
  );
}

export function usePortal(): Portal {
  const found = useContext(PortalContext);
  if (!found) throw new Error('Wrap the portal in PortalProvider');
  return found;
}
