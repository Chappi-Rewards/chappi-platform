// Fraud and risk: public interface. Other modules and the app shell import only from here.
import { Module, type DynamicModule } from '@nestjs/common';
import type { EventRecord, Subscriber } from '../../events.js';
import { CasesController } from './cases.controller.js';
import { CasesService, type CasesDependencies } from './cases.service.js';
import {
  FraudService,
  type FraudDependencies,
  type VerifiedSale,
} from './fraud.service.js';

export type { CaseDecision, CaseStatus, FraudCase } from './cases.service.js';
export type { FraudRule, SaleCheck, VerifiedSale } from './fraud.service.js';
export { CasesService, FraudService };

@Module({})
export class FraudModule {}

// Fraud's subscriber to verification events: every verified sale is checked; a payment
// confirmed later is kept as evidence.
export const FRAUD_SUBSCRIBER = 'fraud.verification';

export function fraudSubscriberFor(service: FraudService): Subscriber {
  return {
    name: FRAUD_SUBSCRIBER,
    async handle(event: EventRecord, client) {
      if (event.event_type === 'sale.verified')
        await service.check(client, event.payload as VerifiedSale);
      if (event.event_type === 'sale.payment_confirmed') {
        await service.paymentConfirmed(
          client,
          (event.payload as { saleId: string }).saleId,
        );
      }
    },
  };
}

export function fraud(deps: FraudDependencies & CasesDependencies): {
  module: DynamicModule;
  service: FraudService;
  cases: CasesService;
  subscriber: Subscriber;
} {
  const service = new FraudService(deps);
  const cases = new CasesService(deps);
  return {
    service,
    cases,
    subscriber: fraudSubscriberFor(service),
    module: {
      module: FraudModule,
      controllers: [CasesController],
      providers: [
        { provide: FraudService, useValue: service },
        { provide: CasesService, useValue: cases },
      ],
    },
  };
}
