-- T1 complete contract: canonical ownership and cross-table invariants.

ALTER TABLE master_products
  ADD COLUMN IF NOT EXISTS gtin_check_valid boolean,
  ADD COLUMN IF NOT EXISTS chappi_code_prefix text;

UPDATE master_products
SET gtin_check_valid = CASE
  WHEN gtin IS NULL THEN NULL
  WHEN gtin !~ '^\d{8,14}$' THEN false
  ELSE true
END
WHERE gtin IS NOT NULL AND gtin_check_valid IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'master_products_gtin_format'
  ) THEN
    ALTER TABLE master_products ADD CONSTRAINT master_products_gtin_format
      CHECK (gtin IS NULL OR gtin ~ '^\d{8,14}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'master_products_chappi_code_format'
  ) THEN
    ALTER TABLE master_products ADD CONSTRAINT master_products_chappi_code_format
      CHECK (chappi_code IS NULL OR char_length(chappi_code) BETWEEN 6 AND 64);
  END IF;
  ALTER TABLE master_products DROP CONSTRAINT IF EXISTS master_products_check;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'master_products_identity'
  ) THEN
    ALTER TABLE master_products ADD CONSTRAINT master_products_identity
      CHECK (gtin IS NOT NULL OR chappi_code IS NOT NULL);
  END IF;
END $$;

ALTER TABLE ledger_accounts
  DROP CONSTRAINT IF EXISTS ledger_accounts_owner_exactly_one;
ALTER TABLE ledger_accounts
  ADD CONSTRAINT ledger_accounts_owner_exactly_one CHECK (
    (account_type = 'shopper' AND owner_user_id IS NOT NULL AND owner_merchant_id IS NULL AND owner_brand_id IS NULL)
    OR (account_type = 'merchant' AND owner_merchant_id IS NOT NULL AND owner_user_id IS NULL AND owner_brand_id IS NULL)
    OR (account_type = 'brand' AND owner_brand_id IS NOT NULL AND owner_user_id IS NULL AND owner_merchant_id IS NULL)
    OR (account_type IN ('chappi_launch', 'platform') AND owner_user_id IS NULL AND owner_merchant_id IS NULL AND owner_brand_id IS NULL)
  );

ALTER TABLE ledger_entries_v2
  DROP CONSTRAINT IF EXISTS ledger_entries_v2_amount_positive;
ALTER TABLE ledger_entries_v2
  ADD CONSTRAINT ledger_entries_v2_amount_positive CHECK (amount_kobo > 0);

ALTER TABLE ledger_entries_v2
  DROP CONSTRAINT IF EXISTS ledger_entries_v2_funder_source;
ALTER TABLE ledger_entries_v2
  ADD CONSTRAINT ledger_entries_v2_funder_source CHECK (
    (source_type = 'opening' AND funder_type = 'chappi_launch')
    OR (source_type = 'sale' AND funder_type = 'merchant')
    OR (source_type = 'campaign' AND funder_type = 'brand')
    OR (source_type = 'refund' AND funder_type IN ('merchant', 'brand', 'chappi_launch'))
    OR (source_type = 'redemption' AND funder_type = 'chappi_launch')
    OR (source_type = 'expiry' AND funder_type IN ('brand', 'chappi_launch'))
    OR (source_type = 'fee' AND funder_type IN ('merchant', 'brand', 'chappi_launch'))
  );

ALTER TABLE sales
  ALTER COLUMN external_reference SET NOT NULL,
  ALTER COLUMN amount_kobo SET NOT NULL,
  ADD COLUMN IF NOT EXISTS sale_type text NOT NULL DEFAULT 'in_store'
    CHECK (sale_type IN ('in_store', 'pickup', 'delivery')),
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS source_record_hash text;

UPDATE sales SET sale_type = channel WHERE sale_type = 'in_store' AND channel IS DISTINCT FROM 'in_store';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sales_verified_shape'
  ) THEN
    ALTER TABLE sales ADD CONSTRAINT sales_verified_shape CHECK (
      (status <> 'verified')
      OR (customer_user_id IS NOT NULL AND verified_at IS NOT NULL AND verification_method IN ('sale_qr', 'phone_otp'))
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sales_amount_positive'
  ) THEN
    ALTER TABLE sales ADD CONSTRAINT sales_amount_positive CHECK (amount_kobo >= 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS sales_external_reference_uidx
  ON sales(merchant_id, external_reference);

ALTER TABLE sale_lines
  DROP CONSTRAINT IF EXISTS sale_lines_product_or_snapshot;
ALTER TABLE sale_lines
  ADD CONSTRAINT sale_lines_product_or_snapshot CHECK (
    product_id IS NOT NULL OR (gtin_snapshot IS NOT NULL AND gtin_snapshot <> '')
  );

ALTER TABLE sale_lines
  DROP CONSTRAINT IF EXISTS sale_lines_line_total_matches;
ALTER TABLE sale_lines
  ADD CONSTRAINT sale_lines_line_total_matches
  CHECK (line_total_kobo = quantity * unit_price_kobo);

CREATE OR REPLACE FUNCTION check_sale_lines_total()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_sale_id bigint;
  actual_total bigint;
  recorded_total bigint;
BEGIN
  target_sale_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.sale_id ELSE NEW.sale_id END;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  SELECT amount_kobo INTO recorded_total FROM sales WHERE id = target_sale_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sale % does not exist', target_sale_id;
  END IF;

  SELECT COALESCE(SUM(line_total_kobo), 0) INTO actual_total
  FROM sale_lines WHERE sale_id = target_sale_id;

  IF actual_total <> recorded_total THEN
    RAISE EXCEPTION 'Sale % line total % does not equal sale amount %', target_sale_id, actual_total, recorded_total;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

DROP TRIGGER IF EXISTS sale_lines_total_insert ON sale_lines;
DROP TRIGGER IF EXISTS sale_lines_total_update ON sale_lines;
DROP TRIGGER IF EXISTS sale_lines_total_delete ON sale_lines;
CREATE CONSTRAINT TRIGGER sale_lines_total_insert
AFTER INSERT OR UPDATE OR DELETE ON sale_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION check_sale_lines_total();

ALTER TABLE store_offers
  ADD COLUMN IF NOT EXISTS stock_confirmed_by text,
  ADD COLUMN IF NOT EXISTS stock_evidence_reference text;

ALTER TABLE store_offers
  DROP CONSTRAINT IF EXISTS store_offers_stock_evidence;
ALTER TABLE store_offers
  ADD CONSTRAINT store_offers_stock_evidence CHECK (
    stock_source = 'merchant'
    OR (stock_source IN ('chappi_retail', 'supplier_receipt') AND stock_evidence_reference IS NOT NULL)
  );

CREATE TABLE IF NOT EXISTS platform_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aggregate_type text NOT NULL,
  aggregate_id text NOT NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0,
  UNIQUE (aggregate_type, aggregate_id, event_type, occurred_at)
);

CREATE INDEX IF NOT EXISTS platform_events_unprocessed_idx
  ON platform_events(processed_at, occurred_at)
  WHERE processed_at IS NULL;

CREATE OR REPLACE FUNCTION prevent_legacy_sales_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Amount-only legacy purchases are not canonical sales';
END;
$$;
