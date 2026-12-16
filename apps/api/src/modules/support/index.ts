// Support: public interface. Tickets from shoppers, stores and distributors, and the ops inbox.
import { Module, type DynamicModule } from '@nestjs/common';
import { SupportController } from './support.controller.js';
import { Support, type SupportDependencies } from './support.service.js';
import { SUPPORT_POOL } from './tokens.js';

export type { SupportDependencies, SupportTicket } from './support.service.js';
export { Support };

@Module({})
export class SupportModule {}

export function support(deps: SupportDependencies): { module: DynamicModule; service: Support } {
  const service = new Support(deps);
  return {
    service,
    module: {
      module: SupportModule,
      controllers: [SupportController],
      providers: [
        { provide: Support, useValue: service },
        { provide: SUPPORT_POOL, useValue: deps.pool },
      ],
    },
  };
}
