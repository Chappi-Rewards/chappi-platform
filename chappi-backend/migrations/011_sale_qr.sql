CREATE TABLE IF NOT EXISTS sale_qr_tokens (
  token_hash text PRIMARY KEY,
  sale_id bigint NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sale_qr_tokens_sale_idx ON sale_qr_tokens(sale_id);
