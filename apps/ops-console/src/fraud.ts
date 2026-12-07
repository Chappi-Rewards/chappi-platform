import type { ChappiApi } from '../../../packages/contracts/src/client.js';
import type { components } from '../../../packages/contracts/src/schema.js';
import { nairaToKobo } from './money.js';

type S = components['schemas'];
export type FraudCase = S['FraudCase'];
export type FraudCaseStatus = S['FraudCaseStatus'];
export type FraudAction = S['CaseActionRequest']['action'];
export type FraudProblem =
  | 'too_short'
  | 'invalid_amount'
  | 'same_person'
  | 'error';

// Fraud cases: a payout hold is placed at once; releasing it or clawing money back needs a
// second person to approve, never the one who asked.
export class FraudDesk {
  constructor(
    private readonly api: ChappiApi,
    private readonly newId: () => string,
  ) {}

  private key() {
    return { 'Idempotency-Key': this.newId() };
  }

  async cases(status?: FraudCaseStatus): Promise<FraudCase[] | null> {
    const { data } = await this.api.GET('/v1/ops/fraud-cases', {
      params: { query: { status } },
    });
    return data ? data.items : null;
  }

  async case(id: string): Promise<FraudCase | null> {
    const { data } = await this.api.GET('/v1/ops/fraud-cases/{caseId}', {
      params: { path: { caseId: id } },
    });
    return data ?? null;
  }

  async hold(
    id: string,
    amount: string,
    note: string,
  ): Promise<FraudCase | FraudProblem> {
    const amountKobo = nairaToKobo(amount);
    if (!amountKobo) return 'invalid_amount';
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST('/v1/ops/fraud-cases/{caseId}/hold', {
      params: { path: { caseId: id }, header: this.key() },
      body: { amountKobo, note: note.trim() },
    });
    return data ?? 'error';
  }

  async request(
    id: string,
    action: FraudAction,
    amount: string,
    note: string,
  ): Promise<FraudCase | FraudProblem> {
    if (note.trim().length < 3) return 'too_short';
    const amountKobo = action === 'clawback' ? nairaToKobo(amount) : null;
    if (action === 'clawback' && !amountKobo) return 'invalid_amount';
    const { data } = await this.api.POST(
      '/v1/ops/fraud-cases/{caseId}/actions',
      {
        params: { path: { caseId: id }, header: this.key() },
        body: {
          action,
          note: note.trim(),
          ...(amountKobo ? { amountKobo } : {}),
        },
      },
    );
    return data ?? 'error';
  }

  async approve(
    fraudCase: FraudCase,
    myId: string,
  ): Promise<FraudCase | FraudProblem> {
    if (fraudCase.pending?.requestedBy === myId) return 'same_person';
    const { data } = await this.api.POST(
      '/v1/ops/fraud-cases/{caseId}/actions/approve',
      {
        params: { path: { caseId: fraudCase.id }, header: this.key() },
      },
    );
    return data ?? 'error';
  }

  async reject(
    fraudCase: FraudCase,
    myId: string,
    note: string,
  ): Promise<FraudCase | FraudProblem> {
    if (fraudCase.pending?.requestedBy === myId) return 'same_person';
    if (note.trim().length < 3) return 'too_short';
    const { data } = await this.api.POST(
      '/v1/ops/fraud-cases/{caseId}/actions/reject',
      {
        params: { path: { caseId: fraudCase.id }, header: this.key() },
        body: { note: note.trim() },
      },
    );
    return data ?? 'error';
  }
}
