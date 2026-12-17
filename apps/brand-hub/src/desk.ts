import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type { Campaign, Claim, Results, Wallet } from './campaigns.js';

type S = components['schemas'];
export type Outcome<T> = { ok: true; value: T } | { ok: false; error: string };

// Everything the Brand Hub reads and changes, through the API contract.
export class Desk {
  constructor(
    private readonly api: ChappiApi,
    private readonly newKey: () => string,
  ) {}

  private key() {
    return { header: { 'Idempotency-Key': this.newKey() } };
  }

  private async outcome<T>(call: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<Outcome<T>> {
    const { data, error, response } = await call;
    if (data !== undefined && response.ok) return { ok: true, value: data };
    const code = (error as { error?: string } | undefined)?.error;
    return { ok: false, error: code ?? `http_${response.status}` };
  }

  async campaigns(): Promise<Campaign[] | null> {
    const { data } = await this.api.GET('/v1/campaigns');
    return data?.items ?? null;
  }

  async campaign(id: string): Promise<Campaign | null> {
    const { data } = await this.api.GET('/v1/campaigns/{campaignId}', { params: { path: { campaignId: id } } });
    return data ?? null;
  }

  async results(id: string): Promise<Results | null> {
    const { data } = await this.api.GET('/v1/campaigns/{campaignId}/results', { params: { path: { campaignId: id } } });
    return data ?? null;
  }

  async wallet(): Promise<Wallet | null> {
    const { data } = await this.api.GET('/v1/brand/wallet');
    return data ?? null;
  }

  async claims(brandId: string): Promise<Claim[] | null> {
    const { data } = await this.api.GET('/v1/brands/{brandId}/claims', { params: { path: { brandId } } });
    return data?.items ?? null;
  }

  claim(brandId: string, productId: string): Promise<Outcome<Claim>> {
    return this.outcome(this.api.POST('/v1/brands/{brandId}/claims', { params: { path: { brandId }, ...this.key() }, body: { productId } }));
  }

  async findProducts(text: string): Promise<S['Product'][]> {
    const digits = text.replace(/\s/g, '');
    const query = /^\d{8,14}$/.test(digits) ? { barcode: digits } : { q: text.trim() };
    const { data } = await this.api.GET('/v1/catalogue/products', { params: { query } });
    return data?.items ?? [];
  }

  create(body: S['NewCampaign']): Promise<Outcome<Campaign>> {
    return this.outcome(this.api.POST('/v1/campaigns', { params: this.key(), body }));
  }

  certify(id: string, certificateNumber: string): Promise<Outcome<Campaign>> {
    return this.outcome(
      this.api.POST('/v1/campaigns/{campaignId}/certificate', { params: { path: { campaignId: id }, ...this.key() }, body: { certificateNumber } }),
    );
  }

  act(id: string, action: 'launch' | 'pause' | 'resume' | 'end'): Promise<Outcome<Campaign>> {
    const path = { campaignId: id };
    const params = { path, ...this.key() };
    if (action === 'launch') return this.outcome(this.api.POST('/v1/campaigns/{campaignId}/launch', { params }));
    if (action === 'pause') return this.outcome(this.api.POST('/v1/campaigns/{campaignId}/pause', { params }));
    if (action === 'resume') return this.outcome(this.api.POST('/v1/campaigns/{campaignId}/resume', { params }));
    return this.outcome(this.api.POST('/v1/campaigns/{campaignId}/end', { params }));
  }
}
