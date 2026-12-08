// Ledger's public interface. Other modules post through it; none writes ledger tables itself.
import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { LEDGER_POOL, LedgerController } from './ledger.controller.js';
import { LedgerService } from './ledger.service.js';

export type { AccountRef, OwnerType, Purpose, RevenueLine } from './accounts.js';
export type { MerchantMonth } from './cap.js';
export { FEE_PARAMS, type FeeSchedule, type Price } from './fees.js';
export type { Funder, SpentLot } from './points.js';
export type {
  Entry,
  LedgerEntry,
  MerchantFee,
  PointsGapCheck,
  PointsSpent,
  Posted,
  Posting,
  TransactionKind,
} from './ledger.service.js';
export { LedgerService };

export function ledger(): LedgerService {
  return new LedgerService();
}

@Module({})
export class LedgerModule {}

// The ledger's routes (GET /v1/me/points) for the app shell.
export function ledgerModule(service: LedgerService, pool: Pool): DynamicModule {
  return {
    module: LedgerModule,
    controllers: [LedgerController],
    providers: [
      { provide: LedgerService, useValue: service },
      { provide: LEDGER_POOL, useValue: pool },
    ],
  };
}
