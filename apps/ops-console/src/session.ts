import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type OpsRole = S['OpsSettings']['roles'][number]['role'];
export type SignInProblem =
  | 'invalid_phone'
  | 'not_registered'
  | 'wrong_code'
  | 'not_ops'
  | 'error';

const OPS_ROLES: readonly string[] = [
  'ops_support',
  'ops_fraud',
  'ops_finance',
  'ops_admin',
];

// Who is signed in to the console, and what their roles let them do.
export class Session {
  token: string | null = null;
  me: S['Me'] | null = null;
  phone: string | null = null;
  actions = new Set<string>();

  constructor(
    readonly api: ChappiApi,
    private readonly newKey: () => string,
  ) {}

  get roles(): OpsRole[] {
    return (this.me?.roles ?? []).filter((r): r is OpsRole =>
      OPS_ROLES.includes(r),
    );
  }

  can(action: string): boolean {
    return this.actions.has(action);
  }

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

  // Signs in, then learns what the person's ops roles allow from the settings.
  async signIn(code: string): Promise<SignInProblem | null> {
    if (!this.phone) return 'invalid_phone';
    const { data, response } = await this.api.POST('/v1/auth/sessions', {
      params: { header: { 'Idempotency-Key': this.newKey() } },
      body: { phone: this.phone, code: code.trim() },
    });
    if (response.status === 400) return 'wrong_code';
    if (!data) return 'error';
    this.token = data.token;
    this.me = data.me;
    if (this.roles.length === 0) {
      this.signOut();
      return 'not_ops';
    }
    const settings = await this.api.GET('/v1/ops/settings');
    if (!settings.data) {
      this.signOut();
      return 'error';
    }
    this.actions = new Set(
      settings.data.roles
        .filter((r) => this.roles.includes(r.role))
        .flatMap((r) => r.canDo),
    );
    return null;
  }

  signOut(): void {
    this.token = null;
    this.me = null;
    this.phone = null;
    this.actions = new Set();
  }
}
