import type { Pool, PoolClient } from 'pg';
import { MERCHANT_MONTHLY_FEE_CAP_BPS } from '../../../../../packages/config/params.js';

// The merchant fee cap (revenue rule 3, ledger rule 7): a merchant's fees in a Lagos calendar
// month never pass MERCHANT_MONTHLY_FEE_CAP_BPS of its Chappi sales that month. The database
// refuses any month row that would.
export interface MerchantMonth {
  month: string;
  salesKobo: number;
  chargedKobo: number;
  rebatedKobo: number;
  capKobo: number;
}

const MONTH = `date_trunc('month', platform.lagos_date($2))::date`;

// Opens the month row if needed and locks it, so two fees for one merchant queue.
async function lockMonth(client: PoolClient, storeId: string, at: Date) {
  await client.query(
    `INSERT INTO ledger.merchant_fee_months (store_id, month, cap_bps) VALUES ($1, ${MONTH}, $3)
     ON CONFLICT DO NOTHING`,
    [storeId, at, MERCHANT_MONTHLY_FEE_CAP_BPS],
  );
  const row = await client.query<{ sales: string; charged: string; cap_bps: number }>(
    `SELECT chappi_sales_kobo AS sales, fees_charged_kobo AS charged, cap_bps
     FROM ledger.merchant_fee_months WHERE store_id = $1 AND month = ${MONTH} FOR UPDATE`,
    [storeId, at],
  );
  return row.rows[0];
}

export async function recordMerchantSales(client: PoolClient, storeId: string, kobo: number, at: Date): Promise<void> {
  if (!Number.isSafeInteger(kobo) || kobo <= 0) throw new Error(`Sales are whole kobo above zero, not ${kobo}`);
  await lockMonth(client, storeId, at);
  await client.query(
    `UPDATE ledger.merchant_fee_months SET chappi_sales_kobo = chappi_sales_kobo + $3
     WHERE store_id = $1 AND month = ${MONTH}`,
    [storeId, at, kobo],
  );
}

// Splits a fee into the part charged and the part rebated, and records both on the month.
export async function splitAtCap(
  client: PoolClient,
  storeId: string,
  feeKobo: number,
  at: Date,
): Promise<{ chargedKobo: number; rebatedKobo: number }> {
  const month = await lockMonth(client, storeId, at);
  const cap = Number((BigInt(month.sales) * BigInt(month.cap_bps)) / 10_000n);
  const room = Math.max(0, cap - Number(month.charged));
  const chargedKobo = Math.min(feeKobo, room);
  const rebatedKobo = feeKobo - chargedKobo;
  await client.query(
    `UPDATE ledger.merchant_fee_months
     SET fees_charged_kobo = fees_charged_kobo + $3, fees_rebated_kobo = fees_rebated_kobo + $4
     WHERE store_id = $1 AND month = ${MONTH}`,
    [storeId, at, chargedKobo, rebatedKobo],
  );
  return { chargedKobo, rebatedKobo };
}

export async function merchantMonth(db: Pool | PoolClient, storeId: string, at: Date): Promise<MerchantMonth> {
  const found = await db.query<{ month: string; sales: string; charged: string; rebated: string; cap_bps: number }>(
    `SELECT to_char(${MONTH}, 'YYYY-MM-DD') AS month, m.chappi_sales_kobo AS sales, m.fees_charged_kobo AS charged,
            m.fees_rebated_kobo AS rebated, m.cap_bps
     FROM (SELECT 1) one
     LEFT JOIN ledger.merchant_fee_months m ON m.store_id = $1 AND m.month = ${MONTH}`,
    [storeId, at],
  );
  const row = found.rows[0];
  const sales = Number(row.sales ?? 0);
  const capBps = row.cap_bps ?? MERCHANT_MONTHLY_FEE_CAP_BPS;
  return {
    month: row.month,
    salesKobo: sales,
    chargedKobo: Number(row.charged ?? 0),
    rebatedKobo: Number(row.rebated ?? 0),
    capKobo: Number((BigInt(sales) * BigInt(capBps)) / 10_000n),
  };
}

// Takes a reversed sale and its fee back off the month. The sales total comes down only as far
// as the fees still charged that month allow, so the cap check keeps holding.
export async function undoMerchantSale(
  client: PoolClient,
  storeId: string,
  undo: { salesKobo: number; chargedKobo: number; rebatedKobo: number },
  at: Date,
): Promise<void> {
  await lockMonth(client, storeId, at);
  await client.query(
    `UPDATE ledger.merchant_fee_months
     SET fees_charged_kobo = fees_charged_kobo - $4,
         fees_rebated_kobo = fees_rebated_kobo - $5,
         chappi_sales_kobo = greatest(chappi_sales_kobo - $3,
                                      CASE WHEN cap_bps = 0 THEN 0
                                           ELSE ceil((fees_charged_kobo - $4) * 10000.0 / cap_bps)::bigint END)
     WHERE store_id = $1 AND month = ${MONTH}`,
    [storeId, at, undo.salesKobo, undo.chargedKobo, undo.rebatedKobo],
  );
}
