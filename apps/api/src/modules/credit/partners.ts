import type { CreditFacts } from './credit.service.js';

// The finance partner (Sterling on SeaBaas, DECISIONS.md Option 2) behind an interface, so the live
// adapter replaces the fake without touching the Credit rail.
export interface CreditPartner {
  readonly name: string;
  // The partner's decision on an application Chappi's own rules let through.
  decide(input: {
    storeId: string;
    type: 'stock' | 'growth';
    product: 'conventional' | 'non_interest';
    requestedKobo: number;
    facts: CreditFacts;
  }): Promise<{ approved: true; limitKobo: number; partnerRef: string } | { approved: false; reason: string; partnerRef: string | null }>;
  // Pays a distributor for goods a store bought on stock credit.
  payDistributor(input: { reference: string; supplierId: string; amountKobo: number }): Promise<{ partnerRef: string }>;
}

// Approves what Chappi's rules allow, in full; refused in production.
export class FakeCreditPartner implements CreditPartner {
  readonly name = 'fake';
  readonly payments: { reference: string; supplierId: string; amountKobo: number }[] = [];

  async decide(input: { storeId: string; requestedKobo: number }) {
    return { approved: true as const, limitKobo: input.requestedKobo, partnerRef: `fake-credit-${input.storeId}-${Date.now()}` };
  }

  async payDistributor(input: { reference: string; supplierId: string; amountKobo: number }) {
    this.payments.push(input);
    return { partnerRef: `fake-credit-pay-${input.reference}` };
  }
}
