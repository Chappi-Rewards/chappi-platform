import { useEffect, useState } from 'react';
import type { ChappiApi } from '../../../../packages/contracts/src/client.js';
import type { components } from '../../../../packages/contracts/src/schema.js';
import { formatBps } from '../../../../packages/i18n/src/format.mjs';
import {
  Button,
  Card,
  LanguagePicker,
  StateView,
  useLanguage,
  useT,
  useTranslator,
} from '../../../../packages/mobile-core/src/index.js';
import { Body, Row, Screen } from '../ui.js';

type S = components['schemas'];
interface Profile {
  me: S['Me'];
  store: S['Store'];
  account: S['PayoutAccount'] | null;
}

async function loadProfile(
  api: ChappiApi,
  storeId: string,
): Promise<Profile | null> {
  const [me, store, wallet] = await Promise.all([
    api.GET('/v1/me'),
    api.GET('/v1/stores/{storeId}', { params: { path: { storeId } } }),
    api.GET('/v1/stores/{storeId}/wallet', { params: { path: { storeId } } }),
  ]);
  if (!me.data || !store.data) return null;
  return {
    me: me.data,
    store: store.data,
    account: wallet.data?.account ?? null,
  };
}

function useProfile(api: ChappiApi, storeId: string) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [failed, setFailed] = useState(false);
  const load = async () => {
    setFailed(false);
    const found = await loadProfile(api, storeId);
    setFailed(!found);
    setProfile(found);
  };
  useEffect(() => {
    void load();
  }, [storeId]);
  return { profile, failed, load };
}

export function MeScreen({
  api,
  storeId,
  onShop,
  onCredit,
  onLanguage,
  onHelp,
  onSignOut,
}: {
  api: ChappiApi;
  storeId: string;
  onShop: () => void;
  onCredit: () => void;
  onLanguage: () => void;
  onHelp: () => void;
  onSignOut: () => void;
}) {
  const t = useT();
  const language = useLanguage();
  const translator = useTranslator();
  const { profile, failed, load } = useProfile(api, storeId);
  const languageName =
    translator.languages().find((l) => l.code === language)?.name ?? language;
  return (
    <Screen
      title={t('merchant.me.title')}
      footer={
        <Button
          label={t('merchant.home.signOut')}
          onPress={onSignOut}
          kind="quiet"
          fullWidth
        />
      }
    >
      {!profile ? (
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      ) : (
        <Card title={profile.me.name}>
          <Body muted>
            {t(
              profile.me.roles.includes('merchant_owner')
                ? 'merchant.me.owner'
                : 'merchant.me.staff',
              { shop: profile.store.name },
            )}
          </Body>
        </Card>
      )}
      <Row
        title={t('merchant.me.shop')}
        detail={t('merchant.me.shopDetail')}
        onPress={onShop}
      />
      <Row
        title={t('merchant.wallet.credit')}
        detail={t('merchant.me.creditDetail')}
        onPress={onCredit}
      />
      <Row
        title={t('merchant.me.language')}
        detail={languageName}
        onPress={onLanguage}
      />
      <Row
        title={t('merchant.home.help')}
        detail={t('merchant.me.helpDetail')}
        onPress={onHelp}
      />
    </Screen>
  );
}

export function ShopDetails({
  api,
  storeId,
  onAccount,
}: {
  api: ChappiApi;
  storeId: string;
  onAccount: () => void;
}) {
  const t = useT();
  const { profile, failed, load } = useProfile(api, storeId);
  if (!profile) {
    return (
      <Screen title={t('merchant.shop.title')}>
        <StateView status={failed ? 'error' : 'loading'} onRetry={load} />
      </Screen>
    );
  }
  const { store, account } = profile;
  return (
    <Screen
      title={t('merchant.shop.title')}
      footer={
        <Button
          label={t('merchant.shop.changeAccount')}
          onPress={onAccount}
          kind="secondary"
          fullWidth
        />
      }
    >
      <Row title={t('merchant.shop.name')} detail={store.name} />
      <Row
        title={t('merchant.shop.address')}
        detail={t('merchant.shop.addressValue', {
          area: store.area,
          landmark: store.landmark,
        })}
      />
      <Row
        title={t('merchant.wallet.account')}
        detail={
          account
            ? `${account.bankName} ****${account.accountNumberLast4}`
            : t('merchant.wallet.noAccount')
        }
      />
      <Row
        title={t('merchant.shop.pointsRate')}
        detail={t('merchant.shop.pointsRateValue', {
          rate: formatBps(store.pointsRateBps),
        })}
      />
      <Row title={t('merchant.shop.id')} detail={store.id} />
    </Screen>
  );
}

export function LanguageScreen() {
  const t = useT();
  return (
    <Screen title={t('merchant.me.language')}>
      <LanguagePicker />
      <Body muted>{t('merchant.me.moreLanguages')}</Body>
    </Screen>
  );
}
