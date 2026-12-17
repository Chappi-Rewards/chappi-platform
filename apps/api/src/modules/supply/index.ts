// Supply routing: public interface. Restock orders between stores and the distributors that serve
// them, distributor offers, and the distributor portal's figures.
import { Module, type DynamicModule } from '@nestjs/common';
import { SupplyController } from './supply.controller.js';
import { Supply, type SupplyDependencies } from './supply.service.js';
import { SUPPLY_POOL } from './tokens.js';

export { Supply, type SupplyDependencies };

@Module({})
export class SupplyModule {}

export function supply(deps: SupplyDependencies): { module: DynamicModule; service: Supply } {
  const service = new Supply(deps);
  return {
    service,
    module: {
      module: SupplyModule,
      controllers: [SupplyController],
      providers: [
        { provide: Supply, useValue: service },
        { provide: SUPPLY_POOL, useValue: deps.pool },
      ],
    },
  };
}
