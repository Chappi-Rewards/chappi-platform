CREATE TABLE IF NOT EXISTS campaign_claim_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id bigint NOT NULL REFERENCES campaigns(id),
  sale_id bigint REFERENCES sales(id),
  user_id bigint NOT NULL REFERENCES users(id),
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  product_id bigint NOT NULL REFERENCES master_products(id),
  units integer NOT NULL CHECK (units > 0),
  shopper_points_kobo bigint NOT NULL DEFAULT 0,
  merchant_points_kobo bigint NOT NULL DEFAULT 0,
  verified_buyer_fee_kobo bigint NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'verified', 'flagged', 'clawed_back')),
  fraud_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS campaign_claim_events_campaign_idx
  ON campaign_claim_events(campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS campaign_claim_events_user_idx
  ON campaign_claim_events(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS campaign_claim_events_merchant_idx
  ON campaign_claim_events(merchant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS field_audits (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'visited', 'passed', 'failed', 'cancelled')),
  scheduled_at timestamptz NOT NULL,
  visited_at timestamptz,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);
