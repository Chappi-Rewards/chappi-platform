-- T1 hardening: invariants, idempotency, expiry, and account lifecycle.

ALTER TABLE ledger_accounts
  ADD COLUMN IF NOT EXISTS owner_brand_id text,
  ADD COLUMN IF NOT EXISTS external_reference text;

CREATE UNIQUE INDEX IF NOT EXISTS ledger_accounts_brand_unique
  ON ledger_accounts(owner_brand_id) WHERE owner_brand_id IS NOT NULL;

ALTER TABLE ledger_entries_v2
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS reversal_of bigint REFERENCES ledger_entries_v2(id);

ALTER TABLE ledger_entries_v2
  DROP CONSTRAINT IF EXISTS ledger_entries_v2_accounts_distinct;
ALTER TABLE ledger_entries_v2
  ADD CONSTRAINT ledger_entries_v2_accounts_distinct
  CHECK (debit_account_id <> credit_account_id);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_entries_v2_idempotency_uidx
  ON ledger_entries_v2(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE sales
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'held', 'paid', 'refunded')),
  ADD COLUMN IF NOT EXISTS phone_verification_phone text,
  ADD COLUMN IF NOT EXISTS phone_verification_code_hash text,
  ADD COLUMN IF NOT EXISTS phone_verification_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS phone_verification_attempts integer NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS sales_idempotency_uidx
  ON sales(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS brands (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'inactive')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name)
);

ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS brand_account_id bigint REFERENCES brands(id);

ALTER TABLE master_products
  ADD COLUMN IF NOT EXISTS brand_id bigint REFERENCES brands(id);

ALTER TABLE redemptions
  ADD COLUMN IF NOT EXISTS idempotency_key text,
  ADD COLUMN IF NOT EXISTS reserved_points_kobo bigint,
  ADD COLUMN IF NOT EXISTS ledger_entry_id bigint REFERENCES ledger_entries_v2(id),
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS redemptions_idempotency_uidx
  ON redemptions(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS account_deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS data_export_requested_at timestamptz;

CREATE OR REPLACE FUNCTION point_balance_kobo(p_user_id bigint)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT COALESCE(SUM(
    CASE
      WHEN l.credit_account_id = a.id AND (l.expires_at IS NULL OR l.expires_at > now()) THEN l.amount_kobo
      WHEN l.debit_account_id = a.id THEN -l.amount_kobo
      ELSE 0
    END
  ), 0)
  FROM ledger_entries_v2 l
  JOIN ledger_accounts a ON a.owner_user_id = p_user_id AND a.account_type = 'shopper'
  WHERE l.credit_account_id = a.id OR l.debit_account_id = a.id
$$;

CREATE OR REPLACE FUNCTION shopper_credit_balance_kobo(p_user_id bigint)
RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT GREATEST(COALESCE(point_balance_kobo(p_user_id), 0), 0);
$$;
