import { PHOTO_MAX_BYTES } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type { Device, Position } from './device.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type Onboarding = S['Onboarding'];
export type ShopType = S['NewOnboarding']['shopType'];
export type Kit = S['OnboardingKit'];
export type OnboardProblem =
  | 'missing_details'
  | 'invalid_phone'
  | 'phone_in_use'
  | 'photo_denied'
  | 'photo_too_large'
  | 'location_denied'
  | 'needs_photo'
  | 'needs_location'
  | 'needs_landmark'
  | 'kit_short'
  | 'owner_setup'
  | 'location'
  | 'kit'
  | 'test_sale'
  | 'error';

// Decoded size of a base64 string.
const bytesOf = (base64: string) =>
  Math.floor((base64.length * 3) / 4) -
  (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0);

// One shop's onboarding in four steps. The owner sets up their own account in step 2; the agent
// never sees their BVN, ID or PIN.
export class Onboard {
  onboarding: Onboarding | null = null;
  photoUrl: string | null = null;
  position: Position | null = null;

  constructor(
    private readonly api: ChappiApi,
    private readonly device: Device,
    private readonly newId: () => string,
  ) {}

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  private get id(): string {
    return this.onboarding!.id;
  }

  async start(
    input: {
      shopName: string;
      ownerName: string;
      ownerPhone: string;
      shopType: ShopType | null;
    },
    prospectId?: string,
  ): Promise<OnboardProblem | null> {
    if (
      input.shopName.trim().length < 2 ||
      input.ownerName.trim().length < 2 ||
      !input.shopType
    )
      return 'missing_details';
    const phone = toInternational(input.ownerPhone);
    if (!phone) return 'invalid_phone';
    const { data, response } = await this.api.POST('/v1/field/onboardings', {
      params: { header: this.key() },
      body: {
        clientOnboardingId: `onboard-${this.newId()}`,
        prospectId,
        shopName: input.shopName.trim(),
        ownerName: input.ownerName.trim(),
        ownerPhone: phone,
        shopType: input.shopType,
      },
    });
    if (response.status === 409) return 'phone_in_use';
    if (!data) return 'error';
    this.onboarding = data;
    return null;
  }

  // The owner's own setup as the bank reports it; step 2 waits until it is done.
  async refresh(): Promise<Onboarding | null> {
    const { data } = await this.api.GET(
      '/v1/field/onboardings/{onboardingId}',
      { params: { path: { onboardingId: this.id } } },
    );
    if (data) this.onboarding = data;
    return data ?? null;
  }

  get ownerReady(): boolean {
    const setup = this.onboarding?.ownerSetup;
    return (
      !!setup &&
      setup.appInstalled &&
      setup.identity === 'checked' &&
      setup.payoutAccount
    );
  }

  async takePhoto(): Promise<OnboardProblem | null> {
    const photo = await this.device.takePhoto();
    if (photo === 'denied') return 'photo_denied';
    if (!photo) return null;
    if (bytesOf(photo.base64) > PHOTO_MAX_BYTES) return 'photo_too_large';
    const { data } = await this.api.POST('/v1/photos', {
      params: { header: this.key() },
      body: { contentType: 'image/jpeg', dataBase64: photo.base64 },
    });
    if (!data) return 'error';
    this.photoUrl = data.url;
    return null;
  }

  async locate(): Promise<OnboardProblem | null> {
    const found = await this.device.locate();
    if (found === 'denied') return 'location_denied';
    if (!found) return 'error';
    this.position = found;
    return null;
  }

  async saveLocation(landmark: string): Promise<OnboardProblem | null> {
    if (!this.photoUrl) return 'needs_photo';
    if (!this.position) return 'needs_location';
    if (landmark.trim().length < 3) return 'needs_landmark';
    const { data } = await this.api.PUT(
      '/v1/field/onboardings/{onboardingId}/location',
      {
        params: { path: { onboardingId: this.id }, header: this.key() },
        body: {
          photoUrl: this.photoUrl,
          ...this.position,
          landmark: landmark.trim(),
        },
      },
    );
    if (!data) return 'error';
    this.onboarding = data;
    return null;
  }

  async saveKit(kit: Kit): Promise<OnboardProblem | null> {
    const { data, response } = await this.api.PUT(
      '/v1/field/onboardings/{onboardingId}/kit',
      {
        params: { path: { onboardingId: this.id }, header: this.key() },
        body: kit,
      },
    );
    if (!data) return response.status === 409 ? 'kit_short' : 'error';
    this.onboarding = data;
    return null;
  }

  // Puts the shop live; refused until every step and the test sale are done.
  async finish(): Promise<OnboardProblem | null> {
    const { data, error } = await this.api.POST(
      '/v1/field/onboardings/{onboardingId}/finish',
      {
        params: { path: { onboardingId: this.id }, header: this.key() },
      },
    );
    if (data) {
      this.onboarding = data;
      return null;
    }
    const code = (error as { error?: string } | undefined)?.error ?? '';
    const step = [
      'owner_setup',
      'location',
      'kit',
      'test_sale',
      'kit_short',
    ].find((s) => code.includes(s));
    return (step as OnboardProblem | undefined) ?? 'error';
  }
}
