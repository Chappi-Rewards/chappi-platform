-- T2 complete master catalogue contract.

ALTER TABLE master_products
  ADD COLUMN IF NOT EXISTS normalized_name text,
  ADD COLUMN IF NOT EXISTS registry_status text NOT NULL DEFAULT 'unverified'
    CHECK (registry_status IN ('unverified', 'gs1_verified', 'chappi_code', 'rejected')),
  ADD COLUMN IF NOT EXISTS registry_reference text,
  ADD COLUMN IF NOT EXISTS barcode_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS submitted_by_merchant_id bigint REFERENCES merchants(id),
  ADD COLUMN IF NOT EXISTS review_sla_at timestamptz;

UPDATE master_products
SET normalized_name = lower(regexp_replace(regexp_replace(trim(coalesce(name, '')), '[^[:alnum:] ]+', ' ', 'g'), '\\s+', ' ', 'g'))
WHERE normalized_name IS NULL;

ALTER TABLE master_products
  ALTER COLUMN normalized_name SET NOT NULL,
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'operator'
    CHECK (source_type IN ('operator', 'merchant_scan', 'gs1_registry', 'unbarcoded'));

CREATE UNIQUE INDEX IF NOT EXISTS master_products_normalized_name_uidx
  ON master_products(normalized_name, size, coalesce(unit, ''));

ALTER TABLE catalogue_review_items
  ADD COLUMN IF NOT EXISTS normalized_name text,
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'merchant_scan'
    CHECK (source_type IN ('merchant_scan', 'photo_intake', 'unbarcoded')),
  ADD COLUMN IF NOT EXISTS review_sla_at timestamptz,
  ADD COLUMN IF NOT EXISTS reason text;

UPDATE catalogue_review_items
SET normalized_name = lower(regexp_replace(regexp_replace(trim(coalesce(name, '')), '[^[:alnum:] ]+', ' ', 'g'), '\\s+', ' ', 'g')),
    review_sla_at = COALESCE(review_sla_at, submitted_at + interval '24 hours')
WHERE normalized_name IS NULL;

CREATE INDEX IF NOT EXISTS catalogue_review_pending_sla_idx
  ON catalogue_review_items(status, review_sla_at);
CREATE INDEX IF NOT EXISTS master_products_gtin_lookup_idx
  ON master_products(gtin) WHERE gtin IS NOT NULL;
CREATE INDEX IF NOT EXISTS master_products_code_lookup_idx
  ON master_products(chappi_code) WHERE chappi_code IS NOT NULL;

CREATE OR REPLACE FUNCTION validate_gtin_check_digit(p_gtin text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  i integer;
  digit integer;
  check_digit integer;
  sum integer := 0;
  payload text;
BEGIN
  IF p_gtin IS NULL THEN RETURN true; END IF;
  IF p_gtin !~ '^\d{8,14}$' THEN RETURN false; END IF;
  payload := left(p_gtin, length(p_gtin) - 1);
  check_digit := right(p_gtin, 1)::integer;
  FOR i IN 1..length(payload) LOOP
    digit := substr(payload, length(payload) - i + 1, 1)::integer;
    sum := sum + digit * CASE WHEN i % 2 = 1 THEN 3 ELSE 1 END;
  END LOOP;
  RETURN ((10 - (sum % 10)) % 10) = check_digit;
END;
$$;

ALTER TABLE master_products
  DROP CONSTRAINT IF EXISTS master_products_gtin_check;
ALTER TABLE master_products
  ADD CONSTRAINT master_products_gtin_check
  CHECK (gtin IS NULL OR validate_gtin_check_digit(gtin));

ALTER TABLE catalogue_review_items
  DROP CONSTRAINT IF EXISTS catalogue_review_gtin_check;
ALTER TABLE catalogue_review_items
  ADD CONSTRAINT catalogue_review_gtin_check
  CHECK (gtin IS NULL OR validate_gtin_check_digit(gtin));

CREATE OR REPLACE FUNCTION maintain_master_product_normalized_name()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.normalized_name := lower(regexp_replace(regexp_replace(trim(coalesce(NEW.name, '')), '[^[:alnum:] ]+', ' ', 'g'), '\\s+', ' ', 'g'));
  IF NEW.gtin IS NULL AND NEW.chappi_code IS NULL THEN
    RAISE EXCEPTION 'A master product requires GTIN or Chappi code';
  END IF;
  IF NEW.gtin IS NOT NULL AND NEW.gtin !~ '^\d{8,14}$' THEN
    RAISE EXCEPTION 'GTIN must contain 8 to 14 digits';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS master_products_normalized_name_trg ON master_products;
CREATE TRIGGER master_products_normalized_name_trg
BEFORE INSERT OR UPDATE OF name, gtin, chappi_code ON master_products
FOR EACH ROW EXECUTE FUNCTION maintain_master_product_normalized_name();

CREATE OR REPLACE FUNCTION maintain_catalogue_review_normalized_name()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.normalized_name := lower(regexp_replace(regexp_replace(trim(coalesce(NEW.name, '')), '[^[:alnum:] ]+', ' ', 'g'), '\\s+', ' ', 'g'));
  NEW.review_sla_at := COALESCE(NEW.review_sla_at, NEW.submitted_at + interval '24 hours');
  IF NEW.gtin IS NULL AND NEW.chappi_code IS NULL THEN
    RAISE EXCEPTION 'A catalogue review item requires GTIN or Chappi code';
  END IF;
  IF NEW.gtin IS NOT NULL AND NEW.gtin !~ '^\d{8,14}$' THEN
    RAISE EXCEPTION 'GTIN must contain 8 to 14 digits';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS catalogue_review_normalized_name_trg ON catalogue_review_items;
CREATE TRIGGER catalogue_review_normalized_name_trg
BEFORE INSERT OR UPDATE OF name, gtin, chappi_code ON catalogue_review_items
FOR EACH ROW EXECUTE FUNCTION maintain_catalogue_review_normalized_name();

ALTER TABLE catalogue_review_items
  DROP CONSTRAINT IF EXISTS catalogue_review_identity;
ALTER TABLE catalogue_review_items
  ADD CONSTRAINT catalogue_review_identity
  CHECK (gtin IS NOT NULL OR chappi_code IS NOT NULL);
