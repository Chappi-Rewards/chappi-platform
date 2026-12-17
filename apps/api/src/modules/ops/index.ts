// Ops console: public interface. Merchants (notes, suspension), shoppers, data requests, the
// audit log and the settings in force.
import { Module, type DynamicModule } from '@nestjs/common';
import { OpsController } from './ops.controller.js';
import { Ops, type OpsDependencies } from './ops.service.js';
import { OPS_POOL } from './tokens.js';

export { Ops, type OpsDependencies };

@Module({})
export class OpsModule {}

export function ops(deps: OpsDependencies): { module: DynamicModule; service: Ops } {
  const service = new Ops(deps);
  return {
    service,
    module: {
      module: OpsModule,
      controllers: [OpsController],
      providers: [
        { provide: Ops, useValue: service },
        { provide: OPS_POOL, useValue: deps.pool },
      ],
    },
  };
}
