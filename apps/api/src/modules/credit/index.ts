// Credit rail: public interface. Stock and growth credit from the finance partner, stock credit
// drawn on delivered restock orders, and repayment from payouts within the cap.
import { Module, type DynamicModule } from '@nestjs/common';
import { CreditController } from './credit.controller.js';
import { Credit, type CreditDependencies, type CreditFacts } from './credit.service.js';
import { CREDIT_POOL } from './tokens.js';

export { Credit, type CreditDependencies, type CreditFacts };
export { FakeCreditPartner, type CreditPartner } from './partners.js';

@Module({})
export class CreditModule {}

export function credit(deps: CreditDependencies): { module: DynamicModule; service: Credit } {
  const service = new Credit(deps);
  return {
    service,
    module: {
      module: CreditModule,
      controllers: [CreditController],
      providers: [
        { provide: Credit, useValue: service },
        { provide: CREDIT_POOL, useValue: deps.pool },
      ],
    },
  };
}
