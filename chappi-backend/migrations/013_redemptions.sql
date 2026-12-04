CREATE TABLE IF NOT EXISTS redemption_partners (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  active boolean NOT NULL DEFAULT false,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS redemptions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  partner_id bigint REFERENCES redemption_partners(id),
  redemption_type text NOT NULL CHECK (redemption_type IN ('airtime', 'data', 'electricity')),
  provider text NOT NULL,
  destination text NOT NULL,
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  provider_reference text,
  status text NOT NULL DEFAULT 'preview'
    CHECK (status IN ('preview', 'pending', 'fulfilled', 'failed', 'reversed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  fulfilled_at timestamptz,
  failure_reason text
);

CREATE INDEX IF NOT EXISTS redemptions_user_idx ON redemptions(user_id, created_at DESC);
