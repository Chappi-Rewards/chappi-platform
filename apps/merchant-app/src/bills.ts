import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { nairaToKobo } from './money.js';
import { toInternational } from './phone.js';

type S = components['schemas'];
export type Biller = S['Biller'];
export type BillKind = S['BillKind'];
export type BillPurchase = S['BillPurchase'];
export type BillProblem =
  | 'choose_biller'
  | 'invalid_customer'
  | 'invalid_amount'
  | 'error';

// What the customer number must look like for each biller, as a shop owner types it.
function customerId(biller: Biller, typed: string): string | null {
  const digits = typed.replace(/[\s-]/g, '');
  switch (biller.customerIdFormat) {
    case 'phone':
      return toInternational(typed);
    case 'meter':
      return /^[0-9]{11}$/.test(digits) ? digits : null;
    case 'smartcard':
      return /^[0-9]{10}$/.test(digits) ? digits : null;
  }
}

// Airtime, data, electricity and TV, paid from the shop's next payout.
export class Bills {
  constructor(
    private readonly api: ChappiApi,
    readonly storeId: string,
    private readonly newId: () => string,
  ) {}

  async billers(kind: BillKind): Promise<Biller[] | null> {
    const { data } = await this.api.GET('/v1/bills/billers', {
      params: { query: { kind } },
    });
    return data ? data.items : null;
  }

  // What the next payout holds now, which the purchase comes out of.
  async dueKobo(): Promise<number | null> {
    const { data } = await this.api.GET('/v1/stores/{storeId}/wallet', {
      params: { path: { storeId: this.storeId } },
    });
    return data ? data.dueKobo : null;
  }

  async buy(
    biller: Biller | null,
    typedCustomer: string,
    typedAmount: string,
  ): Promise<BillPurchase | BillProblem> {
    if (!biller) return 'choose_biller';
    const customer = customerId(biller, typedCustomer);
    if (!customer) return 'invalid_customer';
    const amountKobo = nairaToKobo(typedAmount);
    // Billers take whole naira only, within their limits.
    if (
      !amountKobo ||
      amountKobo % 100 !== 0 ||
      amountKobo < biller.minKobo ||
      amountKobo > biller.maxKobo
    )
      return 'invalid_amount';
    const id = this.newId();
    const { data } = await this.api.POST('/v1/bill-purchases', {
      params: { header: { 'Idempotency-Key': id } },
      body: {
        clientPurchaseId: `bill-${id}`,
        billerId: biller.id,
        customerId: customer,
        amountKobo,
        payWith: 'store_payout',
      },
    });
    return data ?? 'error';
  }
}
