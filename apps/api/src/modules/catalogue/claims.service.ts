import { HttpException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { publishEvent } from '../../events.js';
import type { LedgerService } from '../ledger/index.js';
import type { CatalogueService, Product } from './catalogue.service.js';

export interface BrandClaim {
  id: string;
  brandId: string;
  productId: string;
  product: Product;
  status: 'requested' | 'approved' | 'rejected' | 'expired';
  validFrom: string | null;
  validUntil: string | null;
  reason: string | null;
}

const failure = (status: number, error: string, message: string) => new HttpException({ error, message }, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHOP_TYPES = new Set(['provisions', 'pharmacy', 'bukka', 'beauty', 'other']);

interface ClaimRow {
  id: string;
  brand_id: string;
  product_id: string;
  status: BrandClaim['status'];
  valid_from: string | null;
  valid_until: string | null;
  reason: string | null;
}

const CLAIM_COLUMNS = `id, brand_id, product_id, status, to_char(valid_from, 'YYYY-MM-DD') AS valid_from,
  to_char(valid_until, 'YYYY-MM-DD') AS valid_until, reason`;

// Starter lists, and brand claims: a brand claims a product it makes, ops approve, and the
// claim fee (revenue line catalogue claim) is drawn from the brand's wallet for one year.
export class ClaimsService {
  constructor(
    private readonly deps: { pool: Pool; ledger: LedgerService; products: CatalogueService },
  ) {}

  async starterList(shopType: string): Promise<{ shopType: string; items: Product[] }> {
    if (!SHOP_TYPES.has(shopType)) throw failure(404, 'not_found', 'No starter list for that shop type');
    const rows = await this.deps.pool.query<{ product_id: string }>(
      `SELECT i.product_id FROM catalogue.starter_lists l
       JOIN catalogue.starter_list_items i ON i.starter_list_id = l.id
       JOIN catalogue.products p ON p.id = i.product_id AND p.status = 'active'
       WHERE l.shop_type = $1 ORDER BY i.position`,
      [shopType],
    );
    const items: Product[] = [];
    for (const row of rows.rows) items.push(await this.deps.products.view(this.deps.pool, row.product_id));
    return { shopType, items };
  }

  private async view(db: Pool | PoolClient, row: ClaimRow): Promise<BrandClaim> {
    return {
      id: row.id,
      brandId: row.brand_id,
      productId: row.product_id,
      product: await this.deps.products.view(db, row.product_id),
      status: row.status,
      validFrom: row.valid_from,
      validUntil: row.valid_until,
      reason: row.reason,
    };
  }

  async request(client: PoolClient, userId: string, brandIds: string[], brandId: string, productId: unknown): Promise<BrandClaim> {
    if (!brandIds.includes(brandId)) throw failure(403, 'not_your_brand', 'You do not work for this brand');
    if (typeof productId !== 'string' || !UUID.test(productId)) throw failure(404, 'not_found', 'No such live product');
    const live = await client.query(`SELECT 1 FROM catalogue.products WHERE id = $1 AND status = 'active'`, [productId]);
    if (!live.rowCount) throw failure(404, 'not_found', 'No such live product');
    const claimed = await client.query(`SELECT 1 FROM catalogue.brand_claims WHERE product_id = $1 AND status = 'approved'`, [productId]);
    if (claimed.rowCount) throw failure(409, 'already_claimed', 'Another claim on this product is in force');
    const made = await client.query<ClaimRow>(
      `INSERT INTO catalogue.brand_claims (brand_id, product_id, requested_by) VALUES ($1, $2, $3)
       ON CONFLICT (brand_id, product_id) WHERE status = 'requested' DO NOTHING RETURNING ${CLAIM_COLUMNS}`,
      [brandId, productId, userId],
    );
    if (!made.rows[0]) throw failure(409, 'already_requested', 'This brand already asked to claim this product');
    return this.view(client, made.rows[0]);
  }

  // Products a brand may run campaigns on: its approved claims valid on the day.
  async approvedProducts(db: Pool | PoolClient, brandId: string, on: string): Promise<string[]> {
    const found = await db.query<{ product_id: string }>(
      `SELECT product_id FROM catalogue.brand_claims WHERE brand_id = $1 AND status = 'approved'
       AND (valid_from IS NULL OR valid_from <= $2::date) AND (valid_until IS NULL OR valid_until >= $2::date)`,
      [brandId, on],
    );
    return found.rows.map((r) => r.product_id);
  }

  async brandName(db: Pool | PoolClient, brandId: string): Promise<string | null> {
    const found = await db.query<{ name: string }>('SELECT name FROM catalogue.brands WHERE id = $1', [brandId]);
    return found.rows[0]?.name ?? null;
  }

  async ofBrand(brandIds: string[], brandId: string): Promise<{ items: BrandClaim[] }> {
    if (!brandIds.includes(brandId)) throw failure(403, 'not_your_brand', 'You do not work for this brand');
    const rows = await this.deps.pool.query<ClaimRow>(
      `SELECT ${CLAIM_COLUMNS} FROM catalogue.brand_claims WHERE brand_id = $1 ORDER BY created_at DESC`,
      [brandId],
    );
    const items: BrandClaim[] = [];
    for (const row of rows.rows) items.push(await this.view(this.deps.pool, row));
    return { items };
  }

  async waiting(): Promise<{ items: BrandClaim[] }> {
    const rows = await this.deps.pool.query<ClaimRow>(
      `SELECT ${CLAIM_COLUMNS} FROM catalogue.brand_claims WHERE status = 'requested' ORDER BY created_at`,
    );
    const items: BrandClaim[] = [];
    for (const row of rows.rows) items.push(await this.view(this.deps.pool, row));
    return { items };
  }

  private async requested(client: PoolClient, claimId: string): Promise<ClaimRow> {
    if (!UUID.test(claimId)) throw failure(404, 'not_found', 'No such claim');
    const found = await client.query<ClaimRow>(`SELECT ${CLAIM_COLUMNS} FROM catalogue.brand_claims WHERE id = $1 FOR UPDATE`, [claimId]);
    const row = found.rows[0];
    if (!row) throw failure(404, 'not_found', 'No such claim');
    if (row.status !== 'requested') throw failure(409, 'already_decided', 'This claim was already decided');
    return row;
  }

  // Approval draws the claim fee from the brand's wallet; a wallet that cannot cover it is
  // refused, as Chappi never lends a brand money.
  async approve(client: PoolClient, reviewerId: string, claimId: string, now: Date = new Date()): Promise<BrandClaim> {
    const claim = await this.requested(client, claimId);
    const inForce = await client.query(
      `SELECT 1 FROM catalogue.brand_claims WHERE product_id = $1 AND status = 'approved'`,
      [claim.product_id],
    );
    if (inForce.rowCount) throw failure(409, 'already_claimed', 'Another claim on this product is in force');
    const fee = await this.deps.ledger.feeFor(client, 'catalogue_claim', 0, now);
    const wallet = { ownerType: 'brand', ownerId: claim.brand_id, purpose: 'brand_wallet' } as const;
    const available = -(await this.deps.ledger.balance(client, wallet));
    if (available < fee.feeKobo) throw failure(409, 'wallet_short', 'The brand wallet cannot pay the claim fee');
    const posted = await this.deps.ledger.post(client, {
      kind: 'fee',
      idempotencyKey: `catalogue_claim:${claimId}`,
      source: { type: 'brand_claim', id: claimId },
      memo: `catalogue_claim v${fee.version}`,
      occurredAt: now,
      entries: [
        { account: wallet, amountKobo: fee.feeKobo, feeScheduleId: fee.scheduleId },
        {
          account: { ownerType: 'chappi', purpose: 'revenue', revenueLine: 'catalogue_claim' },
          amountKobo: -fee.feeKobo,
          feeScheduleId: fee.scheduleId,
        },
      ],
    });
    const saved = await client.query<ClaimRow>(
      `UPDATE catalogue.brand_claims
       SET status = 'approved', approved_by = $2, fee_transaction_id = $3,
           valid_from = platform.lagos_date($4), valid_until = platform.lagos_date($4) + interval '1 year'
       WHERE id = $1 RETURNING ${CLAIM_COLUMNS}`,
      [claimId, reviewerId, posted.transactionId, now],
    );
    await publishEvent(client, {
      schema: 'catalogue',
      aggregateType: 'product',
      aggregateId: claim.product_id,
      eventType: 'product.claimed',
      payload: { productId: claim.product_id, brandId: claim.brand_id, claimId, validUntil: saved.rows[0].valid_until },
    });
    return this.view(client, saved.rows[0]);
  }

  async reject(client: PoolClient, reviewerId: string, claimId: string, reason: unknown): Promise<BrandClaim> {
    await this.requested(client, claimId);
    if (typeof reason !== 'string' || !reason.trim()) throw failure(400, 'note_required', 'Tell the brand why');
    const saved = await client.query<ClaimRow>(
      `UPDATE catalogue.brand_claims SET status = 'rejected', reason = $3, approved_by = $2 WHERE id = $1 RETURNING ${CLAIM_COLUMNS}`,
      [claimId, reviewerId, reason.trim()],
    );
    return this.view(client, saved.rows[0]);
  }

  // Claims past their year lapse; the product can be claimed again. Run daily by a worker.
  async expire(client: PoolClient, asOf: Date = new Date()): Promise<number> {
    const lapsed = await client.query(
      `UPDATE catalogue.brand_claims SET status = 'expired' WHERE status = 'approved' AND valid_until <= platform.lagos_date($1)`,
      [asOf],
    );
    return lapsed.rowCount ?? 0;
  }
}
