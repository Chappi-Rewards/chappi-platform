// The Android app downloaded from chappi.store does not update itself the way a Play Store app
// does. It reads the site's download manifest and, when a newer build is out, shows a banner
// that opens the download page. Once the Play Store listing is live, the manifest points there.

export const APP_VERSION = '1.0.0';

declare const process: {
  env: {
    EXPO_PUBLIC_DISTRIBUTION?: string;
    EXPO_PUBLIC_DOWNLOADS_URL?: string;
  };
};

// chappi.store/downloads.json; either entry is null until it is published.
export interface DownloadManifest {
  android: {
    version: string;
    url: string;
    sha256: string;
    sizeBytes: number;
    playStoreUrl?: string | null;
  } | null;
  web: { url: string } | null;
}

export interface UpdateOffer {
  version: string;
  // Where the banner sends the shopper: the Play Store listing once it exists, else the
  // download page.
  url: string;
}

// True for builds handed out from the website rather than an app store.
export function fromWebsite(
  env: { EXPO_PUBLIC_DISTRIBUTION?: string } = process.env,
): boolean {
  return env.EXPO_PUBLIC_DISTRIBUTION === 'website';
}

export function newer(candidate: string, current: string): boolean {
  const parts = (v: string) =>
    v.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const [a, b] = [parts(candidate), parts(current)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

export async function checkForUpdate(
  fetchFn: (
    url: string,
  ) => Promise<{ ok: boolean; json(): Promise<unknown> }> = fetch,
  current: string = APP_VERSION,
  downloadsUrl: string | undefined = process.env.EXPO_PUBLIC_DOWNLOADS_URL,
): Promise<UpdateOffer | null> {
  if (!downloadsUrl) return null;
  const base = downloadsUrl.replace(/\/+$/, '');
  try {
    const response = await fetchFn(`${base}/downloads.json`);
    if (!response.ok) return null;
    const manifest = (await response.json()) as Partial<DownloadManifest>;
    const android = manifest.android;
    if (
      !android ||
      typeof android.version !== 'string' ||
      !newer(android.version, current)
    )
      return null;
    return {
      version: android.version,
      url: android.playStoreUrl || `${base}/download/`,
    };
  } catch {
    // No connection or a bad manifest: try again at the next launch.
    return null;
  }
}
