import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type SignInProblem = 'invalid_phone' | 'not_registered' | 'wrong_code' | 'not_brand' | 'error';

// Who is signed in to the Brand Hub: a brand's staff, working for one brand.
export class Session {
  token: string | null = null;
  me: S['Me'] | null = null;
  phone: string | null = null;

  constructor(
    readonly api: ChappiApi,
    private readonly newKey: () => string,
  ) {}

  async sendCode(typed: string): Promise<SignInProblem | null> {
    const phone = toInternational(typed);
    if (!phone) return 'invalid_phone';
    const { response } = await this.api.POST('/v1/auth/codes', {
      params: { header: { 'Idempotency-Key': this.newKey() } },
      body: { phone },
    });
    if (response.status === 404) return 'not_registered';
    if (!response.ok) return 'error';
    this.phone = phone;
    return null;
  }

  async signIn(code: string): Promise<SignInProblem | null> {
    if (!this.phone) return 'invalid_phone';
    const { data, response } = await this.api.POST('/v1/auth/sessions', {
      params: { header: { 'Idempotency-Key': this.newKey() } },
      body: { phone: this.phone, code: code.trim() },
    });
    if (response.status === 400) return 'wrong_code';
    if (!data) return 'error';
    if (!data.me.roles.includes('brand')) return 'not_brand';
    this.token = data.token;
    this.me = data.me;
    return null;
  }

  signOut(): void {
    this.token = null;
    this.me = null;
    this.phone = null;
  }
}
