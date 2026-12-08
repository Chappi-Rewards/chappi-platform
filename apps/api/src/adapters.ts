import type { Pool } from 'pg';
import {
  FakeRegistry,
  NoRegistry,
  OpenSearchIndex,
  PostgresSearch,
  type BarcodeRegistry,
  type SearchIndex,
} from './modules/catalogue/index.js';
import {
  AfricasTalkingSms,
  FakeChannel,
  FcmPush,
  ProviderChain,
  TermiiSms,
  WhatsAppCloud,
  type ChannelAdapter,
  type Fetch,
  type ServiceAccount,
} from './modules/notifications/index.js';

type Env = Record<string, string | undefined>;
type SendChannel = ChannelAdapter['channel'];

// The one place a provider is chosen for each message channel. NOTIFY_<CHANNEL>_ADAPTER names
// one provider or several in order, such as "termii,africastalking". Each provider's keys come
// from its own settings; a missing one stops startup with its name. Fakes are refused in
// production.
function need(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function provider(env: Env, channel: SendChannel, name: string, fetchFn: Fetch): ChannelAdapter {
  if (name === 'fake') {
    if (env.NODE_ENV === 'production') throw new Error(`NOTIFY_${channel.toUpperCase()}_ADAPTER=fake is refused in production`);
    return new FakeChannel(channel);
  }
  if (channel === 'sms' && name === 'termii') {
    return new TermiiSms(
      {
        apiKey: need(env, 'TERMII_API_KEY'),
        senderId: need(env, 'TERMII_SENDER_ID'),
        baseUrl: env.TERMII_BASE_URL ?? 'https://api.ng.termii.com',
      },
      fetchFn,
    );
  }
  if (channel === 'sms' && name === 'africastalking') {
    return new AfricasTalkingSms(
      {
        username: need(env, 'AT_USERNAME'),
        apiKey: need(env, 'AT_API_KEY'),
        senderId: need(env, 'AT_SENDER_ID'),
        baseUrl: env.AT_BASE_URL ?? 'https://api.africastalking.com',
      },
      fetchFn,
    );
  }
  if (channel === 'whatsapp' && name === 'whatsapp_cloud') {
    return new WhatsAppCloud(
      {
        phoneNumberId: need(env, 'WHATSAPP_PHONE_NUMBER_ID'),
        accessToken: need(env, 'WHATSAPP_ACCESS_TOKEN'),
        apiVersion: env.WHATSAPP_API_VERSION ?? 'v25.0',
        templates: {
          sign_in_code: {
            name: need(env, 'WHATSAPP_CODE_TEMPLATE'),
            language: env.WHATSAPP_TEMPLATE_LANGUAGE ?? 'en',
          },
        },
      },
      fetchFn,
    );
  }
  if (channel === 'push' && name === 'fcm') {
    let account: ServiceAccount;
    try {
      account = JSON.parse(Buffer.from(need(env, 'FCM_SERVICE_ACCOUNT'), 'base64').toString('utf8'));
    } catch (error) {
      if (error instanceof Error && error.message.endsWith('is required')) throw error;
      throw new Error('FCM_SERVICE_ACCOUNT must be the service account JSON, base64 encoded');
    }
    if (!account.project_id || !account.client_email || !account.private_key) {
      throw new Error('FCM_SERVICE_ACCOUNT lacks project_id, client_email or private_key');
    }
    return new FcmPush(account, fetchFn);
  }
  throw new Error(`NOTIFY_${channel.toUpperCase()}_ADAPTER: ${name} is not a ${channel} provider`);
}

export function channelAdapters(env: Env, fetchFn: Fetch = fetch): ChannelAdapter[] {
  return (['push', 'sms', 'whatsapp'] as const).map((channel) => {
    const names = (env[`NOTIFY_${channel.toUpperCase()}_ADAPTER`] ?? 'fake')
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    const providers = names.map((name) => provider(env, channel, name, fetchFn));
    if (providers.length === 0) throw new Error(`NOTIFY_${channel.toUpperCase()}_ADAPTER names no provider`);
    return providers.length === 1 ? providers[0] : new ProviderChain(providers);
  });
}

// An outside barcode registry behind lookups. Chappi builds its own catalogue, so the default is
// none: an unknown barcode goes to the review queue as a store submission. "fake" is for tests.
export function barcodeRegistry(env: Env): BarcodeRegistry {
  const choice = env.CATALOGUE_REGISTRY_ADAPTER ?? 'none';
  if (choice === 'none') return new NoRegistry();
  if (choice === 'fake' && env.NODE_ENV !== 'production') return new FakeRegistry();
  throw new Error(`CATALOGUE_REGISTRY_ADAPTER=${choice} is not available`);
}

// Where product search runs: PostgreSQL by default, OpenSearch when chosen with its address.
export function catalogueSearch(env: Env, pool: Pool): SearchIndex {
  const choice = env.CATALOGUE_SEARCH_ADAPTER ?? 'postgres';
  if (choice === 'postgres') return new PostgresSearch(pool);
  if (choice === 'opensearch') {
    return new OpenSearchIndex({
      url: need(env, 'OPENSEARCH_URL'),
      index: env.OPENSEARCH_INDEX ?? 'products',
      username: env.OPENSEARCH_USERNAME,
      password: env.OPENSEARCH_PASSWORD,
    });
  }
  throw new Error(`CATALOGUE_SEARCH_ADAPTER=${choice} is not available`);
}
