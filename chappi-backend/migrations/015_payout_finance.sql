CREATE TABLE IF NOT EXISTS finance_partners (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS merchant_consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  finance_partner_id bigint NOT NULL REFERENCES finance_partners(id),
  consented_at timestamptz,
  revoked_at timestamptz,
  source text NOT NULL DEFAULT 'merchant_app'
);

CREATE TABLE IF NOT EXISTS payout_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payout_id bigint NOT NULL REFERENCES payouts(id) ON DELETE CASCADE,
  line_type text NOT NULL CHECK (line_type IN ('sale', 'refund', 'reward_fee', 'campaign_bonus', 'commission', 'collection', 'bills', 'restock')),
  amount_kobo bigint NOT NULL,
  source_type text,
  source_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payout_lines_payout_idx ON payout_lines(payout_id);
