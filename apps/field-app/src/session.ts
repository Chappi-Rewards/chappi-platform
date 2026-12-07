import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { toInternational } from './phone.js';

type Me = components['schemas']['Me'];
export type SignInProblem =
  | 'invalid_phone'
  | 'not_registered'
  | 'wrong_code'
  | 'not_field'
  | 'error';
export type FieldRole = 'field_agent' | 'field_supervisor' | 'city_manager';

// Who is signed in on this phone. Only field staff may use the field app.
export class Session {
  token: string | null = null;
  me: Me | null = null;
  phone: string | null = null;

  constructor(
    readonly api: ChappiApi,
    private readonly newKey: () => string = () => crypto.randomUUID(),
  ) {}

  // The most senior field role the person holds, which decides the views they see.
  get role(): FieldRole | null {
    const roles = this.me?.roles ?? [];
    if (roles.includes('city_manager')) return 'city_manager';
    if (roles.includes('field_supervisor')) return 'field_supervisor';
    if (roles.includes('field_agent')) return 'field_agent';
    return null;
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
    if (!this.role) {
      this.signOut();
      return 'not_field';
    }
    return null;
  }

  signOut(): void {
    this.token = null;
    this.me = null;
    this.phone = null;
  }
}
