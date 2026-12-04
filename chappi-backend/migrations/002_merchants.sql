CREATE TABLE IF NOT EXISTS merchants (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  api_key_hash text NOT NULL UNIQUE,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS purchases (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES merchants(id),
  external_reference text NOT NULL,
  amount_kobo bigint NOT NULL CHECK (amount_kobo > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  claimed_by_user_id bigint REFERENCES users(id),
  ledger_entry_id bigint REFERENCES ledger_entries(id),
  UNIQUE (merchant_id, external_reference)
);

CREATE TABLE IF NOT EXISTS purchase_qr_tokens (
  token_hash text PRIMARY KEY,
  purchase_id bigint NOT NULL REFERENCES purchases(id)
);

CREATE INDEX IF NOT EXISTS purchase_qr_tokens_purchase_id_idx ON purchase_qr_tokens(purchase_id);
