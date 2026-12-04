CREATE TABLE IF NOT EXISTS compliance_campaign_records (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  campaign_id bigint NOT NULL REFERENCES campaigns(id),
  fccpc_certificate text NOT NULL,
  terms_document_url text,
  complaint_count integer NOT NULL DEFAULT 0,
  retained_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS privacy_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id),
  request_type text NOT NULL CHECK (request_type IN ('export', 'deletion', 'correction', 'withdraw_consent')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  notes text
);
