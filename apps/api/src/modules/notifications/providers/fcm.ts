import { createSign } from 'node:crypto';
import { refused, type ChannelAdapter, type Fetch, type Outgoing } from '../channels.js';

// Firebase Cloud Messaging HTTP v1, for Android and, through the APNs key held in Firebase,
// for iPhones. Authorised with a short-lived OAuth token minted from the service account.
export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URI = 'https://oauth2.googleapis.com/token';
const TOKEN_SECONDS = 3600;

export class FcmPush implements ChannelAdapter {
  readonly channel = 'push' as const;
  readonly provider = 'fcm';
  private token: { value: string; until: number } | null = null;

  constructor(
    private readonly account: ServiceAccount,
    private readonly fetchFn: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  private async accessToken(): Promise<string> {
    if (this.token && this.token.until > this.now() + 60_000) return this.token.value;
    const seconds = Math.floor(this.now() / 1000);
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({
      iss: this.account.client_email,
      scope: SCOPE,
      aud: this.account.token_uri ?? TOKEN_URI,
      iat: seconds,
      exp: seconds + TOKEN_SECONDS,
    })}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.account.private_key).toString('base64url');
    const response = await this.fetchFn(this.account.token_uri ?? TOKEN_URI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }).toString(),
    });
    if (!response.ok) throw await refused('fcm token', response);
    const body = (await response.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error('fcm token gave no access_token');
    this.token = { value: body.access_token, until: this.now() + (body.expires_in ?? TOKEN_SECONDS) * 1000 };
    return body.access_token;
  }

  // Sent to every device the person has; taken when at least one device takes it.
  async send(message: Outgoing): Promise<{ providerRef: string }> {
    const tokens = message.to.pushTokens ?? [];
    if (tokens.length === 0) throw new Error('no push token');
    const auth = await this.accessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`;
    const errors: string[] = [];
    for (const token of tokens) {
      const response = await this.fetchFn(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token,
            notification: { title: 'Chappi', body: message.text },
            data: { template: message.template },
            android: { priority: 'high' },
          },
        }),
      });
      if (response.ok) {
        const body = (await response.json()) as { name?: string };
        if (body.name) return { providerRef: body.name };
      }
      errors.push((await refused(this.provider, response)).message);
    }
    throw new Error(errors.join('; '));
  }
}
