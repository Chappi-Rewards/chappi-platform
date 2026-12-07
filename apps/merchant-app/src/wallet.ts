import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { nairaToKobo } from './money.js';

type S = components['schemas'];
export type StoreWallet = S['StoreWallet'];
export type Payout = S['Payout'];
export type MoneyLine = S['MoneyLine'];
export type Statement = S['MonthlyStatement'];
export type Bank = S['Bank'];
export type PayoutAccount = S['PayoutAccount'];
export type StoreCredit = S['StoreCredit'];
export type CreditProduct = S['CreditProduct'];
export type CreditApplication = S['CreditApplication'];
export type AccountProblem = 'choose_bank' | 'invalid_number' | 'not_confirmed';
export type CreditProblem =
  | 'consent_required'
  | 'invalid_amount'
  | 'choose_supplier'
  | 'not_available'
  | 'error';

// The shop's money: the next payout, past payouts, statements, the payout account and credit.
export class Wallet {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  private get path() {
    return { path: { storeId: this.storeId } };
  }

  // The wallet with the itemised payout being built today.
  async summary(): Promise<{
    wallet: StoreWallet;
    today: Payout | null;
  } | null> {
    const [wallet, payouts] = await Promise.all([
      this.api.GET('/v1/stores/{storeId}/wallet', { params: this.path }),
      this.payouts(),
    ]);
    if (!wallet.data || !payouts) return null;
    return {
      wallet: wallet.data,
      today: payouts.find((p) => p.status === 'building') ?? null,
    };
  }

  async payouts(): Promise<Payout[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/payouts', {
      params: this.path,
    });
    return data ? data.items : null;
  }

  async statements(): Promise<Statement[] | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/statements', {
      params: this.path,
    });
    return data ? data.items : null;
  }

  async banks(): Promise<Bank[] | null> {
    const { data } = await this.api.GET('/v1/banks');
    return data ? data.items : null;
  }

  // The bank confirms the account name before payouts move to it.
  async setAccount(
    bankCode: string | null,
    accountNumber: string,
  ): Promise<PayoutAccount | AccountProblem> {
    if (!bankCode) return 'choose_bank';
    const number = accountNumber.replace(/\s/g, '');
    if (!/^[0-9]{10}$/.test(number)) return 'invalid_number';
    const { data } = await this.api.PUT('/v1/stores/{storeId}/payout-account', {
      params: { ...this.path, header: { 'Idempotency-Key': this.newId() } },
      body: { bankCode, accountNumber: number },
    });
    return data ?? 'not_confirmed';
  }

  async credit(): Promise<StoreCredit | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/credit', {
      params: this.path,
    });
    return data ?? null;
  }

  async applyForStockCredit(
    product: CreditProduct,
    consent: boolean,
  ): Promise<CreditApplication | CreditProblem> {
    if (!consent) return 'consent_required';
    return this.apply({
      type: 'stock',
      product,
      consentToShareSalesHistory: true,
    });
  }

  // Growth credit, for Partner Stores, is paid by the finance partner straight to a supplier.
  async applyForGrowthCredit(
    product: CreditProduct,
    consent: boolean,
    amount: string,
    supplierId: string | null,
  ): Promise<CreditApplication | CreditProblem> {
    if (!consent) return 'consent_required';
    const requestedKobo = nairaToKobo(amount);
    if (!requestedKobo) return 'invalid_amount';
    if (!supplierId) return 'choose_supplier';
    return this.apply({
      type: 'growth',
      product,
      consentToShareSalesHistory: true,
      requestedKobo,
      supplierId,
    });
  }

  private async apply(
    body: S['NewCreditApplication'],
  ): Promise<CreditApplication | CreditProblem> {
    const { data, response } = await this.api.POST(
      '/v1/stores/{storeId}/credit/applications',
      {
        params: { ...this.path, header: { 'Idempotency-Key': this.newId() } },
        body,
      },
    );
    if (data) return data;
    return response.status === 400 && body.type === 'growth'
      ? 'invalid_amount'
      : response.status === 409 || response.status === 403
        ? 'not_available'
        : 'error';
  }
}

// Fees as a share of sales, in basis points, rounded down.
export function feeShareBps(feesKobo: number, salesKobo: number): number {
  return salesKobo > 0 ? Math.floor((feesKobo * 10_000) / salesKobo) : 0;
}
