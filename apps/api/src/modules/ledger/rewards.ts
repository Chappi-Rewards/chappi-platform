import type { Pool, PoolClient } from 'pg';
import {
  MERCHANT_POINTS_DEFAULT_BPS,
  MERCHANT_POINTS_MAX_BPS,
  MERCHANT_POINTS_MIN_BPS,
  POINT_VALUE_KOBO,
} from '../../../../../packages/config/params.js';
import type { EventRecord, Subscriber } from '../../events.js';
import { issueAccounts, consumeLot } from './points.js';
import { recordMerchantSales, undoMerchantSale } from './cap.js';
import type { LedgerService } from './ledger.service.js';

type Db = Pool | PoolClient;

// A sale once Fraud has checked it (sale.cleared or sale.flagged). Merchant-funded points and
// the rewards fee post either way; Fraud's outcome decides only campaign rewards.
export interface CheckedSale {
  saleId: string;
  storeId: string;
  shopperId: string;
  totalKobo: number;
  soldAt: string;
}

export interface RewardsDependencies {
  ledger: LedgerService;
  // The store's own points rate, in basis points of the sale (Offers and stock).
  rates: { pointsRateOf(db: Db, storeId: string): Promise<number> };
  stores: { nameOf(storeId: string, db: Db): Promise<string | null> };
  // Queues the shopper's receipt in the same transaction (Notifications); a worker sends it.
  receipts: {
    queue(client: PoolClient, userId: string, templateKey: string, data: Record<string, string>, channels: ('in_app' | 'push')[]): Promise<string>;
  };
}

interface RewardsRow {
  sale_id: string;
  store_id: string | null;
  shopper_id: string | null;
  sale_kobo: string | null;
  points: string | null;
  sold_at: Date | null;
  points_transaction_id: string | null;
  fee_transaction_id: string | null;
  status: 'posted' | 'reversed';
}

// Rewards on every verified sale (in-store-sale.md, steps 5 and 6): the shopper gets the store's
// own points, paid by the store, and the store pays the rewards fee on rewarded sales. Each sale
// posts once; a reversal or claw-back undoes it once.
export class SaleRewards {
  constructor(private readonly deps: RewardsDependencies) {}

  async post(client: PoolClient, sale: CheckedSale): Promise<{ posted: boolean; points: number; feeKobo: number }> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('ledger:sale-rewards:' || $1, 0))`, [sale.saleId]);
    const earlier = await client.query<RewardsRow>('SELECT * FROM ledger.sale_rewards WHERE sale_id = $1', [sale.saleId]);
    if (earlier.rows[0]) {
      const row = earlier.rows[0];
      return { posted: false, points: row.status === 'posted' ? Number(row.points) : 0, feeKobo: 0 };
    }
    const ledger = this.deps.ledger;
    const soldAt = new Date(sale.soldAt);
    const stored = await this.deps.rates.pointsRateOf(client, sale.storeId);
    const rate = Math.min(MERCHANT_POINTS_MAX_BPS, Math.max(MERCHANT_POINTS_MIN_BPS, stored || MERCHANT_POINTS_DEFAULT_BPS));
    // Whole points only, rounded down, so the store never pays for a fraction of a point.
    const points = Math.floor((sale.totalKobo * rate) / 10_000 / POINT_VALUE_KOBO);
    const source = { type: 'sale', id: sale.saleId };
    await recordMerchantSales(client, sale.storeId, sale.totalKobo, soldAt);

    let pointsTx: string | null = null;
    let feeTx: string | null = null;
    let feeKobo = 0;
    if (points > 0) {
      pointsTx = (
        await ledger.issuePoints(client, {
          shopperId: sale.shopperId,
          points,
          funder: { type: 'merchant', id: sale.storeId },
          idempotencyKey: `sale:${sale.saleId}:points`,
          source,
          at: soldAt,
        })
      ).transactionId;
      const fee = await ledger.feeFor(client, 'rewards_fee', sale.totalKobo, soldAt);
      if (fee.feeKobo > 0) {
        const charged = await ledger.chargeMerchantFee(client, {
          storeId: sale.storeId,
          line: 'rewards_fee',
          baseKobo: sale.totalKobo,
          idempotencyKey: `sale:${sale.saleId}:rewards_fee`,
          source,
          at: soldAt,
        });
        feeTx = charged.transactionId;
        feeKobo = charged.feeKobo;
      }
    }
    await client.query(
      `INSERT INTO ledger.sale_rewards (sale_id, store_id, shopper_id, sale_kobo, rate_bps, points, sold_at,
              points_transaction_id, fee_transaction_id, status, posted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'posted', now())`,
      [sale.saleId, sale.storeId, sale.shopperId, sale.totalKobo, rate, points, soldAt, pointsTx, feeTx],
    );
    if (points > 0) {
      const balance = await ledger.pointsOf(client, sale.shopperId);
      const shop = (await this.deps.stores.nameOf(sale.storeId, client)) ?? 'the shop';
      await this.deps.receipts.queue(
        client,
        sale.shopperId,
        'sale_receipt',
        { points: String(points), balance: String(balance), shop, saleId: sale.saleId },
        ['in_app', 'push'],
      );
    }
    return { posted: true, points, feeKobo };
  }

  // Undoes a sale's rewards once. Points the shopper has not spent go back to the store; points
  // already spent stay spent. The fee is refunded whole and the month's cap figures restored.
  async reverse(client: PoolClient, saleId: string, reason: string): Promise<{ reversed: boolean }> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('ledger:sale-rewards:' || $1, 0))`, [saleId]);
    const found = await client.query<RewardsRow>('SELECT * FROM ledger.sale_rewards WHERE sale_id = $1', [saleId]);
    const row = found.rows[0];
    if (!row) {
      await client.query(
        `INSERT INTO ledger.sale_rewards (sale_id, status, reversed_at, reversal_reason) VALUES ($1, 'reversed', now(), $2)`,
        [saleId, reason],
      );
      return { reversed: true };
    }
    if (row.status === 'reversed') return { reversed: false };
    const ledger = this.deps.ledger;
    let charged = 0;
    let rebated = 0;
    if (row.points_transaction_id) await this.takeBackPoints(client, row, reason);
    if (row.fee_transaction_id) {
      const parts = await client.query<{ purpose: string; amount: string }>(
        `SELECT a.purpose, e.amount_kobo AS amount FROM ledger.entries e JOIN ledger.accounts a ON a.id = e.account_id
         WHERE e.transaction_id = $1`,
        [row.fee_transaction_id],
      );
      charged = Number(parts.rows.find((p) => p.purpose === 'merchant_payable')?.amount ?? 0);
      rebated = Number(parts.rows.find((p) => p.purpose === 'cap_rebate')?.amount ?? 0);
      await ledger.reverse(client, { transactionId: row.fee_transaction_id, reason, idempotencyKey: `sale:${saleId}:rewards_fee:reversal` });
    }
    await undoMerchantSale(
      client,
      row.store_id as string,
      { salesKobo: Number(row.sale_kobo), chargedKobo: charged, rebatedKobo: rebated },
      row.sold_at as Date,
    );
    await client.query(`UPDATE ledger.sale_rewards SET status = 'reversed', reversed_at = now(), reversal_reason = $2 WHERE sale_id = $1`, [
      saleId,
      reason,
    ]);
    return { reversed: true };
  }

  private async takeBackPoints(client: PoolClient, row: RewardsRow, reason: string): Promise<void> {
    const ledger = this.deps.ledger;
    const lot = (
      await client.query<{ id: string; points_initial: string; points_remaining: string }>(
        'SELECT id, points_initial, points_remaining FROM ledger.point_lots WHERE source_transaction_id = $1 FOR UPDATE',
        [row.points_transaction_id],
      )
    ).rows[0];
    const initial = Number(lot.points_initial);
    const left = Number(lot.points_remaining);
    if (left === initial) {
      const undone = await ledger.reverse(client, {
        transactionId: row.points_transaction_id as string,
        reason,
        idempotencyKey: `sale:${row.sale_id}:points:reversal`,
      });
      await consumeLot(client, lot.id, undone.transactionId, initial);
      return;
    }
    if (left === 0) return;
    const { from, to } = issueAccounts(row.shopper_id as string, { type: 'merchant', id: row.store_id as string });
    const back = await ledger.post(client, {
      kind: 'clawback',
      idempotencyKey: `sale:${row.sale_id}:points:clawback`,
      entries: [
        { account: to, amountKobo: left * POINT_VALUE_KOBO },
        { account: from, amountKobo: -left * POINT_VALUE_KOBO },
      ],
      source: { type: 'sale', id: row.sale_id },
      memo: `${left} of ${initial} points unspent: ${reason}`,
    });
    await consumeLot(client, lot.id, back.transactionId, left);
  }
}

// The Ledger's subscribers: rewards post after Fraud has checked the sale (risk events), and come
// off when Verification reverses the sale or a fraud case claws it back.
export const LEDGER_RISK_SUBSCRIBER = 'ledger.risk';
export const LEDGER_SALES_SUBSCRIBER = 'ledger.verification';

export function rewardsSubscribers(service: SaleRewards): { riskSubscriber: Subscriber; salesSubscriber: Subscriber } {
  return {
    riskSubscriber: {
      name: LEDGER_RISK_SUBSCRIBER,
      async handle(event: EventRecord, client) {
        if (event.event_type === 'sale.cleared' || event.event_type === 'sale.flagged') {
          await service.post(client, event.payload as CheckedSale);
        }
        const decided = event.payload as { decision?: string; saleIds?: string[] };
        if (event.event_type === 'case.decided' && decided.decision === 'claw_back') {
          for (const saleId of decided.saleIds ?? []) await service.reverse(client, saleId, 'Fraud case clawed back the sale');
        }
      },
    },
    salesSubscriber: {
      name: LEDGER_SALES_SUBSCRIBER,
      async handle(event: EventRecord, client) {
        if (event.event_type !== 'sale.reversed') return;
        const reversed = event.payload as { saleId: string; reason: string };
        await service.reverse(client, reversed.saleId, reversed.reason);
      },
    },
  };
}
