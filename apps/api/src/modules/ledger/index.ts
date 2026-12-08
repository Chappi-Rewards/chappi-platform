// Ledger's public interface. Other modules post through it; none writes ledger tables itself.
import { LedgerService } from './ledger.service.js';

export type { AccountRef, OwnerType, Purpose, RevenueLine } from './accounts.js';
export type { MerchantMonth } from './cap.js';
export { FEE_PARAMS, type FeeSchedule, type Price } from './fees.js';
export type { Entry, LedgerEntry, MerchantFee, Posted, Posting, TransactionKind } from './ledger.service.js';
export { LedgerService };

export function ledger(): LedgerService {
  return new LedgerService();
}
