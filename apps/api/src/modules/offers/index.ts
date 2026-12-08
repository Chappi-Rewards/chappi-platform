// Offers and stock: public interface.
import { Module, type DynamicModule } from '@nestjs/common';
import type { EventRecord, Subscriber } from '../../events.js';
import { NearbyController, OffersController } from './offers.controller.js';
import { OffersService, type OffersDependencies } from './offers.service.js';

export type {
  NearbyOffer,
  NewStore,
  Offer,
  PricedLine,
  Store,
  SyncResult,
} from './offers.service.js';
export { OffersService };

@Module({})
export class OffersModule {}

// Offers' subscriber to catalogue events: a merge moves offers to the product kept.
export const OFFERS_SUBSCRIBER = 'offers.catalogue';

export function offersSubscriberFor(service: OffersService): Subscriber {
  return {
    name: OFFERS_SUBSCRIBER,
    async handle(event: EventRecord, client) {
      if (event.event_type !== 'product.merged') return;
      const payload = event.payload as {
        productId: string;
        mergedInto: string;
      };
      await service.moveProduct(client, payload.productId, payload.mergedInto);
    },
  };
}

// Offers' subscriber to verification events: a verified sale takes its units off the stock.
export const OFFERS_SALES_SUBSCRIBER = 'offers.verification';

export function salesSubscriberFor(service: OffersService): Subscriber {
  return {
    name: OFFERS_SALES_SUBSCRIBER,
    async handle(event: EventRecord, client) {
      if (event.event_type !== 'sale.verified') return;
      await service.takeSaleStock(
        client,
        event.payload as {
          saleId: string;
          storeId: string;
          verifiedAt: string;
          lines: { productId: string; quantity: number }[];
        },
      );
    },
  };
}

export function offers(deps: OffersDependencies): {
  module: DynamicModule;
  service: OffersService;
  subscriber: Subscriber;
  salesSubscriber: Subscriber;
} {
  const service = new OffersService(deps);
  return {
    service,
    subscriber: offersSubscriberFor(service),
    salesSubscriber: salesSubscriberFor(service),
    module: {
      module: OffersModule,
      controllers: [OffersController, NearbyController],
      providers: [{ provide: OffersService, useValue: service }],
    },
  };
}
