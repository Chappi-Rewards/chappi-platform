// Campaigns: public interface. Brand points-on-purchase campaigns, the brand wallet, store
// joins, shopper offers, rewards on cleared sales, the bonus hold and results.
import { Module, type DynamicModule } from '@nestjs/common';
import type { EventRecord, Subscriber } from '../../events.js';
import { CampaignsController } from './campaigns.controller.js';
import { Campaigns, type CampaignsDependencies } from './campaigns.service.js';
import { CAMPAIGNS_POOL } from './tokens.js';

export type { Campaign, CampaignsDependencies } from './campaigns.service.js';
export { Campaigns, pickHoldout, rewardTerms } from './campaigns.service.js';

export const CAMPAIGNS_RISK_SUBSCRIBER = 'campaigns.risk';
export const CAMPAIGNS_SALES_SUBSCRIBER = 'campaigns.verification';

@Module({})
export class CampaignsModule {}

export function campaigns(deps: CampaignsDependencies): {
  module: DynamicModule;
  service: Campaigns;
  riskSubscriber: Subscriber;
  salesSubscriber: Subscriber;
} {
  const service = new Campaigns(deps);
  return {
    service,
    module: {
      module: CampaignsModule,
      controllers: [CampaignsController],
      providers: [
        { provide: Campaigns, useValue: service },
        { provide: CAMPAIGNS_POOL, useValue: deps.pool },
      ],
    },
    // Rewards follow Fraud: a cleared sale earns them; a clawed-back one loses held bonuses.
    riskSubscriber: {
      name: CAMPAIGNS_RISK_SUBSCRIBER,
      async handle(event: EventRecord, client) {
        if (event.event_type === 'sale.cleared') {
          await service.rewardSale(client, event.payload as { saleId: string; storeId: string; shopperId: string | null; soldAt: string });
        }
        const decided = event.payload as { decision?: string; saleIds?: string[] };
        if (event.event_type === 'case.decided' && decided.decision === 'claw_back') {
          for (const saleId of decided.saleIds ?? []) await service.clawBack(client, saleId, 'Fraud case clawed back the sale');
        }
      },
    },
    salesSubscriber: {
      name: CAMPAIGNS_SALES_SUBSCRIBER,
      async handle(event: EventRecord, client) {
        if (event.event_type !== 'sale.reversed') return;
        const reversed = event.payload as { saleId: string; reason: string };
        await service.clawBack(client, reversed.saleId, reversed.reason);
      },
    },
  };
}
