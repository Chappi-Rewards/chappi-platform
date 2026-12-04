CREATE TABLE IF NOT EXISTS catalogue_review_items (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  merchant_id bigint REFERENCES merchants(id),
  gtin text,
  chappi_code text,
  name text,
  brand text,
  size text,
  unit text,
  category text,
  photos jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'review'
    CHECK (status IN ('review', 'approved', 'rejected')),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text,
  master_product_id bigint REFERENCES master_products(id)
);

CREATE INDEX IF NOT EXISTS catalogue_review_status_idx
  ON catalogue_review_items(status, submitted_at);

ALTER TABLE store_offers
  ADD COLUMN IF NOT EXISTS stock_source text NOT NULL DEFAULT 'merchant'
    CHECK (stock_source IN ('merchant', 'chappi_retail', 'supplier_receipt'));

ALTER TABLE store_offers
  ADD COLUMN IF NOT EXISTS stock_check_required_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmed_by_user_id bigint REFERENCES users(id);
