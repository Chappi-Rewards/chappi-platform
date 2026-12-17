import type { Pool, PoolClient } from 'pg';

export type OwnerType = 'shopper' | 'merchant' | 'brand' | 'supplier' | 'chappi' | 'partner';
export type Purpose =
  | 'points_merchant_funded'
  | 'points_brand_funded'
  | 'points_launch_funded'
  | 'points_engagement_funded'
  | 'merchant_payable'
  | 'merchant_bonus_held'
  | 'brand_wallet'
  | 'supplier_payable'
  | 'cash_at_partner'
  | 'partner_float'
  | 'clearing'
  | 'revenue'
  | 'cap_rebate'
  | 'launch_budget'
  | 'engagement_budget'
  // Pickup order payments Chappi holds until handover or refund.
  | 'orders_held';
export type RevenueLine =
  | 'rewards_fee'
  | 'order_commission'
  | 'collections'
  | 'bills_airtime'
  | 'restock_routing'
  | 'catalogue_claim'
  | 'verified_buyer_fee'
  | 'campaign_setup'
  | 'promoted_listings'
  | 'pro_plan'
  | 'sellout_reports'
  | 'credit_referral'
  | 'supply_margin';

// One account per party and purpose (ledger rule 5). Chappi and partner accounts have no owner
// ID; every other party's account does.
export interface AccountRef {
  ownerType: OwnerType;
  ownerId?: string | null;
  purpose: Purpose;
  revenueLine?: RevenueLine;
}

// Which side an account grows on: what Chappi holds grows by debits, what it owes by credits.
const DEBIT_NORMAL = new Set<Purpose>(['cash_at_partner', 'partner_float', 'clearing', 'cap_rebate', 'launch_budget', 'engagement_budget']);

function check(ref: AccountRef): void {
  const shared = ref.ownerType === 'chappi' || ref.ownerType === 'partner';
  if (ref.ownerType === 'chappi' && ref.ownerId) throw new Error(`A Chappi ${ref.purpose} account has no owner`);
  if (!shared && !ref.ownerId) throw new Error(`A ${ref.ownerType} ${ref.purpose} account needs an owner`);
  if ((ref.purpose === 'revenue') !== Boolean(ref.revenueLine)) {
    throw new Error('A revenue account, and only a revenue account, names its revenue line');
  }
}

const key = (ref: AccountRef) => `${ref.ownerType}|${ref.ownerId ?? ''}|${ref.purpose}|${ref.revenueLine ?? ''}`;

// Finds an account, opening it the first time a party needs it. Accounts never change, so their
// IDs are kept once found.
export class Accounts {
  private readonly known = new Map<string, string>();

  async idOf(db: Pool | PoolClient, ref: AccountRef): Promise<string> {
    check(ref);
    const cached = this.known.get(key(ref));
    if (cached) return cached;
    const values = [ref.ownerType, ref.ownerId ?? null, ref.purpose, ref.revenueLine ?? null];
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO ledger.accounts (owner_type, owner_id, purpose, revenue_line, normal_side)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (owner_type, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), purpose, coalesce(revenue_line, ''))
       DO NOTHING RETURNING id`,
      [...values, DEBIT_NORMAL.has(ref.purpose) ? 'debit' : 'credit'],
    );
    // An account opened in this transaction may still roll back with it, so only one that was
    // already committed is remembered.
    if (inserted.rows[0]) return inserted.rows[0].id;
    const found = await db.query<{ id: string; mine: boolean }>(
      `SELECT id, coalesce(xmin::text = (pg_current_xact_id_if_assigned()::text::bigint % 4294967296)::text, false) AS mine
       FROM ledger.accounts
       WHERE owner_type = $1 AND owner_id IS NOT DISTINCT FROM $2 AND purpose = $3
         AND revenue_line IS NOT DISTINCT FROM $4`,
      values,
    );
    const id = found.rows[0].id;
    if (!found.rows[0].mine) this.known.set(key(ref), id);
    return id;
  }
}
