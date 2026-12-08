// Verification's public interface. Other modules and the app shell import only from here.
import { Module, type DynamicModule } from '@nestjs/common';
import { VerificationController } from './verification.controller.js';
import {
  VerificationService,
  type VerificationDependencies,
} from './verification.service.js';

export { FakeSaleCodeSender, type SaleCodeSender } from './codes.js';
export { qrKeyFrom } from './qr.js';
export type {
  PaymentMethod,
  Sale,
  SaleLine,
  VerificationDependencies,
} from './verification.service.js';
export { VerificationService };

@Module({})
export class VerificationModule {}

export function verification(deps: VerificationDependencies): {
  module: DynamicModule;
  service: VerificationService;
} {
  const service = new VerificationService(deps);
  return {
    service,
    module: {
      module: VerificationModule,
      controllers: [VerificationController],
      providers: [{ provide: VerificationService, useValue: service }],
    },
  };
}
