import { AUDIT_MAX_PHOTOS } from '../../../packages/config/params.js';
import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import type { Device } from './device.js';
import { takeAndSend, type PhotoProblem } from './photos.js';
import { isPending, reach, type FieldSync } from './sync.js';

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
    private readonly sync?: FieldSync,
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

  // What happened at the visit; asking for support opens a ticket for the owner. With no
  // connection the visit is kept on the phone and sent later.
  async recordVisit(
    shop: { storeId: string; shopName: string },
    actions: FollowUpAction[],
  ): Promise<FollowUp | 'choose_action' | 'saved_offline' | null> {
    if (actions.length === 0) return 'choose_action';
    const unique = [...new Set(actions)];
    const reply = await reach(() =>
      this.api.POST('/v1/field/follow-ups/{storeId}/visits', {
        params: { path: { storeId: shop.storeId }, header: this.key() },
        body: { actions: unique },
      }),
    );
    if (reply === 'offline') {
      if (!this.sync) return null;
      await this.sync.save({
        kind: 'visit',
        storeId: shop.storeId,
        shopName: shop.shopName,
        actions: unique,
      });
      return 'saved_offline';
    }
    return reply.data ?? null;
  }

  async audits(): Promise<FieldAudit[] | null> {
    const { data } = await this.api.GET('/v1/field/audits');
    return data ? data.items : null;
  }

  async addAuditPhoto(
    photoUrls: string[],
  ): Promise<string[] | AuditProblem | null> {
    if (photoUrls.length >= AUDIT_MAX_PHOTOS) return 'too_many_photos';
    const sent = await takeAndSend(
      this.api,
      this.device,
      this.newId,
      !!this.sync,
    );
    if (!sent || typeof sent === 'string') return sent;
    return [...photoUrls, sent.url];
  }

  // Photos taken with no connection, or a submission that cannot reach Chappi, keep the whole
  // audit on the phone to send later.
  async submitAudit(
    audit: FieldAudit,
    answers: {
      open: boolean | null;
      realTraffic: boolean | null;
      stripsOnShelf: boolean | null;
    },
    photos: string[],
    note: string,
  ): Promise<FieldAudit | AuditProblem | 'saved_offline'> {
    const { open, realTraffic, stripsOnShelf } = answers;
    if (open === null || realTraffic === null || stripsOnShelf === null)
      return 'answer_all';
    if (photos.length === 0) return 'needs_photo';
    const body = { open, realTraffic, stripsOnShelf, note: note.trim() };
    const keep = async () => {
      await this.sync!.save({
        kind: 'audit',
        auditId: audit.id,
        shopName: audit.shopName,
        body,
        photos,
      });
      return 'saved_offline' as const;
    };
    if (this.sync && photos.some(isPending)) return keep();
    const reply = await reach(() =>
      this.api.POST('/v1/field/audits/{auditId}', {
        params: { path: { auditId: audit.id }, header: this.key() },
        body: { ...body, photoUrls: photos },
      }),
    );
    if (reply === 'offline') return this.sync ? keep() : 'error';
    return reply.data ?? 'error';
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
