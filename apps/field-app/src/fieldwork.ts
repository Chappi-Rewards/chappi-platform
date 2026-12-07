import { AUDIT_MAX_PHOTOS } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type { Device } from './device.js';
import { takeAndSend, type PhotoProblem } from './photos.js';

type S = components['schemas'];
export type FollowUpList = S['FollowUpList'];
export type FollowUp = S['FollowUp'];
export type FollowUpAction = S['FollowUpAction'];
export type FieldAudit = S['FieldAudit'];
export type FieldKit = S['FieldKit'];
export type KitItem = S['NewKitRequest']['item'];
export type KitRequest = S['KitRequest'];
export type AuditProblem =
  | PhotoProblem
  | 'answer_all'
  | 'needs_photo'
  | 'too_many_photos';

// The agent's shops after onboarding, their audits and the kit in their bag.
export class FieldWork {
  constructor(
    private readonly api: ChappiApi,
    private readonly device: Device,
    private readonly newId: () => string,
  ) {}

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  async followUps(): Promise<FollowUpList | null> {
    const { data } = await this.api.GET('/v1/field/follow-ups');
    return data ?? null;
  }

  async followUp(storeId: string): Promise<FollowUp | null> {
    const list = await this.followUps();
    return (
      [...(list?.noSaleYet ?? []), ...(list?.selling ?? [])].find(
        (f) => f.storeId === storeId,
      ) ?? null
    );
  }

  // What happened at the visit; asking for support opens a ticket for the owner.
  async recordVisit(
    storeId: string,
    actions: FollowUpAction[],
  ): Promise<FollowUp | 'choose_action' | null> {
    if (actions.length === 0) return 'choose_action';
    const { data } = await this.api.POST(
      '/v1/field/follow-ups/{storeId}/visits',
      {
        params: { path: { storeId }, header: this.key() },
        body: { actions: [...new Set(actions)] },
      },
    );
    return data ?? null;
  }

  async audits(): Promise<FieldAudit[] | null> {
    const { data } = await this.api.GET('/v1/field/audits');
    return data ? data.items : null;
  }

  async addAuditPhoto(
    photoUrls: string[],
  ): Promise<string[] | AuditProblem | null> {
    if (photoUrls.length >= AUDIT_MAX_PHOTOS) return 'too_many_photos';
    const sent = await takeAndSend(this.api, this.device, this.newId);
    if (!sent || typeof sent === 'string') return sent;
    return [...photoUrls, sent.url];
  }

  async submitAudit(
    auditId: string,
    answers: {
      open: boolean | null;
      realTraffic: boolean | null;
      stripsOnShelf: boolean | null;
    },
    photoUrls: string[],
    note: string,
  ): Promise<FieldAudit | AuditProblem> {
    const { open, realTraffic, stripsOnShelf } = answers;
    if (open === null || realTraffic === null || stripsOnShelf === null)
      return 'answer_all';
    if (photoUrls.length === 0) return 'needs_photo';
    const { data } = await this.api.POST('/v1/field/audits/{auditId}', {
      params: { path: { auditId }, header: this.key() },
      body: { open, realTraffic, stripsOnShelf, photoUrls, note: note.trim() },
    });
    return data ?? 'error';
  }

  async kit(): Promise<FieldKit | null> {
    const { data } = await this.api.GET('/v1/field/kit');
    return data ?? null;
  }

  async requestKit(
    item: KitItem,
    quantity: number,
  ): Promise<KitRequest | 'invalid_quantity' | 'hub_short' | null> {
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500)
      return 'invalid_quantity';
    const { data, response } = await this.api.POST('/v1/field/kit-requests', {
      params: { header: this.key() },
      body: { item, quantity },
    });
    if (response.status === 409) return 'hub_short';
    return data ?? null;
  }
}
