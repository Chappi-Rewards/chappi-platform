// Ledger's public interface. Other modules post through it; none writes ledger tables itself.
import { Module, type DynamicModule } from '@nestjs/common';
import type { Pool } from 'pg';
import { LEDGER_POOL, LedgerController } from './ledger.controller.js';
import type { Subscriber } from '../../events.js';
import { CheckIns } from './checkins.js';
import { LedgerService } from './ledger.service.js';
import { rewardsSubscribers, SaleRewards, type RewardsDependencies } from './rewards.js';

export type { AccountRef, OwnerType, Purpose, RevenueLine } from './accounts.js';
export type { MerchantMonth } from './cap.js';
export { FEE_PARAMS, type FeeSchedule, type Price } from './fees.js';
export type { Funder, SpentLot } from './points.js';
export type {
  Entry,
  LedgerEntry,
  MerchantFee,
  PointsActivity,
  PointsGapCheck,
  PointsSpent,
  Posted,
  Posting,
  TransactionKind,
} from './ledger.service.js';
export { LedgerService };
export { merchantLineKind, type MerchantFigures, type MerchantLine, type MerchantLineKind } from './ledger.service.js';
export { CheckIns, lagosDay, type CheckInState } from './checkins.js';
export { LEDGER_RISK_SUBSCRIBER, LEDGER_SALES_SUBSCRIBER, SaleRewards, type CheckedSale } from './rewards.js';

// Rewards on verified sales: the service and the two subscribers that drive it.
export function rewards(deps: RewardsDependencies): { service: SaleRewards; riskSubscriber: Subscriber; salesSubscriber: Subscriber } {
  const service = new SaleRewards(deps);
  return { service, ...rewardsSubscribers(service) };
}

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
      { provide: CheckIns, useValue: new CheckIns(service) },
    ],
  };
}
