-- T1: canonical platform records.
-- Existing users, merchants, products and ledger_entries remain compatibility records
-- while the platform-specific domain is added below.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS home_area text,
  ADD COLUMN IF NOT EXISTS consent_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_policy_version text,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS points_rate_basis_points integer NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision,
  ADD COLUMN IF NOT EXISTS opening_hours jsonb,
  ADD COLUMN IF NOT EXISTS pro_plan boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS store_type text NOT NULL DEFAULT 'independent'
    CHECK (store_type IN ('independent', 'chappi_store')),
  ADD COLUMN IF NOT EXISTS pickup_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS master_products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  gtin text UNIQUE,
  chappi_code text UNIQUE,
  brand text,
  name text NOT NULL,
  size text,
  unit text,
  category text,
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'review', 'active', 'inactive')),
  submitted_by text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (gtin IS NOT NULL OR chappi_code IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS master_products_status_idx ON master_products(status, name);
CREATE INDEX IF NOT EXISTS master_products_category_idx ON master_products(category);

CREATE TABLE IF NOT EXISTS store_offers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  product_id bigint NOT NULL REFERENCES master_products(id),
  price_kobo bigint NOT NULL CHECK (price_kobo > 0),
  stock_count bigint NOT NULL DEFAULT 0 CHECK (stock_count >= 0),
  last_confirmed_at timestamptz NOT NULL DEFAULT now(),
  hidden_reason text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, product_id)
);

CREATE INDEX IF NOT EXISTS store_offers_product_idx ON store_offers(product_id, active);
CREATE INDEX IF NOT EXISTS store_offers_merchant_idx ON store_offers(merchant_id, active);

CREATE TABLE IF NOT EXISTS sales (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  external_reference text,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  customer_user_id bigint REFERENCES users(id),
  channel text NOT NULL CHECK (channel IN ('in_store', 'pickup', 'delivery')),
  verification_method text NOT NULL CHECK (verification_method IN ('sale_qr', 'phone_otp', 'pending')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'unverified', 'reversed')),
  amount_kobo bigint NOT NULL CHECK (amount_kobo >= 0),
  merchant_points_rate_basis_points integer,
  merchant_reward_kobo bigint,
  verified_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  UNIQUE (merchant_id, external_reference)
);

CREATE INDEX IF NOT EXISTS sales_merchant_created_idx ON sales(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sales_customer_created_idx ON sales(customer_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS sale_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sale_id bigint NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id bigint REFERENCES master_products(id),
  quantity bigint NOT NULL CHECK (quantity > 0),
  unit_price_kobo bigint NOT NULL CHECK (unit_price_kobo >= 0),
  line_total_kobo bigint NOT NULL CHECK (line_total_kobo >= 0),
  gtin_snapshot text,
  name_snapshot text NOT NULL
);

CREATE INDEX IF NOT EXISTS sale_lines_sale_idx ON sale_lines(sale_id);
CREATE INDEX IF NOT EXISTS sale_lines_product_idx ON sale_lines(product_id);

CREATE TABLE IF NOT EXISTS ledger_accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_type text NOT NULL CHECK (account_type IN ('shopper', 'merchant', 'brand', 'chappi_launch', 'platform')),
  owner_user_id bigint REFERENCES users(id),
  owner_merchant_id bigint REFERENCES merchants(id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_accounts_user_unique
  ON ledger_accounts(owner_user_id) WHERE owner_user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ledger_accounts_merchant_unique
  ON ledger_accounts(owner_merchant_id) WHERE owner_merchant_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ledger_entries_v2 (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  debit_account_id bigint NOT NULL REFERENCES ledger_accounts(id),
  credit_account_id bigint NOT NULL REFERENCES ledger_accounts(id),
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  source_type text NOT NULL CHECK (source_type IN ('opening', 'sale', 'campaign', 'redemption', 'refund', 'expiry', 'fee')),
  source_id text,
  funder_type text NOT NULL CHECK (funder_type IN ('merchant', 'brand', 'chappi_launch')),
  funder_id text,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ledger_entries_v2_source_idx ON ledger_entries_v2(source_type, source_id);
CREATE INDEX IF NOT EXISTS ledger_entries_v2_created_idx ON ledger_entries_v2(created_at DESC);

CREATE TABLE IF NOT EXISTS campaigns (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  brand_id text NOT NULL,
  product_id bigint NOT NULL REFERENCES master_products(id),
  campaign_type text NOT NULL CHECK (campaign_type IN (
    'points_on_purchase', 'instant_discount', 'bundle', 'trial', 'repeat_purchase',
    'sell_through_target', 'stocking', 'display'
  )),
  name text NOT NULL,
  rewards jsonb NOT NULL DEFAULT '{}'::jsonb,
  area_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  starts_at timestamptz,
  ends_at timestamptz,
  wallet_kobo bigint NOT NULL DEFAULT 0 CHECK (wallet_kobo >= 0),
  fccpc_certificate text,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'active', 'paused', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS campaigns_product_status_idx ON campaigns(product_id, status);

CREATE TABLE IF NOT EXISTS campaign_wallet_transactions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id bigint NOT NULL REFERENCES campaigns(id),
  amount_kobo bigint NOT NULL,
  transaction_type text NOT NULL CHECK (transaction_type IN ('prefund', 'top_up', 'reward', 'fee', 'refund')),
  source_type text,
  source_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payouts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  gross_kobo bigint NOT NULL DEFAULT 0,
  fees_kobo bigint NOT NULL DEFAULT 0,
  held_kobo bigint NOT NULL DEFAULT 0,
  net_kobo bigint NOT NULL DEFAULT 0,
  bank_reference text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'paid', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz
);

CREATE INDEX IF NOT EXISTS payouts_merchant_period_idx ON payouts(merchant_id, period_start, period_end);

-- Create one shopper ledger account whenever a user is inserted or updated.
INSERT INTO ledger_accounts (account_type, owner_user_id, name)
SELECT 'shopper', u.id, COALESCE(u.name, u.phone)
FROM users u
WHERE u.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM ledger_accounts a WHERE a.owner_user_id = u.id
  );

CREATE OR REPLACE FUNCTION create_shopper_ledger_account()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO ledger_accounts (account_type, owner_user_id, name)
  VALUES ('shopper', NEW.id, COALESCE(NEW.name, NEW.phone))
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_create_ledger_account ON users;
CREATE TRIGGER users_create_ledger_account
AFTER INSERT ON users
FOR EACH ROW EXECUTE FUNCTION create_shopper_ledger_account();
