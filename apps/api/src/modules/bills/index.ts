// Bills and airtime: public interface (T13).
import { Module, type DynamicModule } from '@nestjs/common';
import { BillsController } from './bills.controller.js';
import { Bills, type BillsDependencies } from './bills.service.js';
import { BILLS_POOL } from './tokens.js';

export { FakeBillsPartner, type Biller, type BillKind, type BillResult, type BillsPartner } from './partners.js';
export type { BillPurchase, BillsDependencies } from './bills.service.js';
export { Bills };

@Module({})
export class BillsModule {}

export function bills(deps: BillsDependencies): { module: DynamicModule; service: Bills } {
  const service = new Bills(deps);
  return {
    service,
    module: {
      module: BillsModule,
      controllers: [BillsController],
      providers: [
        { provide: Bills, useValue: service },
        { provide: BILLS_POOL, useValue: deps.pool },
      ],
    },
  };
}
