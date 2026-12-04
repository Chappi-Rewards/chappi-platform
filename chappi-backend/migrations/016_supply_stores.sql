CREATE TABLE IF NOT EXISTS supplier_distributors (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  category text NOT NULL,
  city text NOT NULL,
  margin_basis_points integer NOT NULL CHECK (margin_basis_points >= 600),
  credit_terms_days integer NOT NULL CHECK (credit_terms_days >= 21),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS managed_supply_switches (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  category text NOT NULL,
  city text NOT NULL,
  active_store_count integer NOT NULL DEFAULT 0,
  gross_margin_basis_points integer NOT NULL DEFAULT 0,
  supplier_agreement boolean NOT NULL DEFAULT false,
  finance_partner boolean NOT NULL DEFAULT false,
  measured_from date NOT NULL,
  status text NOT NULL DEFAULT 'off' CHECK (status IN ('off', 'candidate', 'on')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (category, city)
);

CREATE TABLE IF NOT EXISTS chappi_store_metrics (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  period_month date NOT NULL,
  sales_kobo bigint NOT NULL DEFAULT 0,
  gross_margin_kobo bigint NOT NULL DEFAULT 0,
  rent_kobo bigint NOT NULL DEFAULT 0,
  staff_kobo bigint NOT NULL DEFAULT 0,
  power_kobo bigint NOT NULL DEFAULT 0,
  platform_fees_kobo bigint NOT NULL DEFAULT 0,
  shrinkage_kobo bigint NOT NULL DEFAULT 0,
  other_kobo bigint NOT NULL DEFAULT 0,
  contribution_kobo bigint NOT NULL DEFAULT 0,
  UNIQUE (merchant_id, period_month)
);
