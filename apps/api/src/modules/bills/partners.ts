export type BillKind = 'airtime' | 'data' | 'electricity' | 'tv';

// The API's Biller (packages/contracts).
export interface Biller {
  id: string;
  name: string;
  kind: BillKind;
  minKobo: number;
  maxKobo: number;
  customerIdFormat: 'phone' | 'meter' | 'smartcard';
}

export interface BillResult {
  status: 'success' | 'failed';
  aggregatorRef: string | null;
  // The prepaid electricity token, when there is one.
  token: string | null;
}

// The bills aggregator (docs/spec/partners.md, bills row). The fake stands in until the chosen
// aggregator's API documentation and keys arrive.
export interface BillsPartner {
  readonly name: string;
  billers(): Promise<Biller[]>;
  // Buys once per reference: the same reference sent again returns the first result.
  purchase(input: { reference: string; billerId: string; customerId: string; amountKobo: number }): Promise<BillResult>;
  floatBalanceKobo(): Promise<number>;
}

const SAMPLE: Biller[] = [
  { id: 'mtn-airtime', name: 'MTN airtime', kind: 'airtime', minKobo: 5_000, maxKobo: 5_000_000, customerIdFormat: 'phone' },
  { id: 'airtel-airtime', name: 'Airtel airtime', kind: 'airtime', minKobo: 5_000, maxKobo: 5_000_000, customerIdFormat: 'phone' },
  { id: 'glo-airtime', name: 'Glo airtime', kind: 'airtime', minKobo: 5_000, maxKobo: 5_000_000, customerIdFormat: 'phone' },
  { id: 'mtn-data', name: 'MTN data', kind: 'data', minKobo: 10_000, maxKobo: 5_000_000, customerIdFormat: 'phone' },
  { id: 'aedc', name: 'Abuja Electricity (AEDC) prepaid', kind: 'electricity', minKobo: 100_000, maxKobo: 50_000_000, customerIdFormat: 'meter' },
  { id: 'kaedco', name: 'Kaduna Electric prepaid', kind: 'electricity', minKobo: 100_000, maxKobo: 50_000_000, customerIdFormat: 'meter' },
  { id: 'kedco', name: 'Kano Electricity (KEDCO) prepaid', kind: 'electricity', minKobo: 100_000, maxKobo: 50_000_000, customerIdFormat: 'meter' },
  { id: 'dstv', name: 'DStv', kind: 'tv', minKobo: 100_000, maxKobo: 10_000_000, customerIdFormat: 'smartcard' },
  { id: 'gotv', name: 'GOtv', kind: 'tv', minKobo: 100_000, maxKobo: 10_000_000, customerIdFormat: 'smartcard' },
];

// Fails for a customer number ending in 0000, so refunds can be shown and tested.
export class FakeBillsPartner implements BillsPartner {
  readonly name = 'fake';
  private readonly done = new Map<string, BillResult>();
  private sold = 0;

  constructor(private balanceKobo = 1_000_000_000) {}

  async billers(): Promise<Biller[]> {
    return SAMPLE;
  }

  async purchase(input: { reference: string; billerId: string; customerId: string; amountKobo: number }): Promise<BillResult> {
    const earlier = this.done.get(input.reference);
    if (earlier) return earlier;
    const biller = SAMPLE.find((b) => b.id === input.billerId);
    const fails = !biller || input.customerId.endsWith('0000') || input.amountKobo > this.balanceKobo;
    this.sold += 1;
    const result: BillResult = fails
      ? { status: 'failed', aggregatorRef: null, token: null }
      : {
          status: 'success',
          aggregatorRef: `fake-bill-${input.reference}`,
          token: biller.kind === 'electricity' ? String(48_210_375_916_204_000_000n + BigInt(this.sold)) : null,
        };
    if (!fails) this.balanceKobo -= input.amountKobo;
    this.done.set(input.reference, result);
    return result;
  }

  async floatBalanceKobo(): Promise<number> {
    return this.balanceKobo;
  }
}
