-- T3: complete shopper identity, consent, lifecycle and privacy contracts.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS profile_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS consent_source text,
  ADD COLUMN IF NOT EXISTS consent_ip_hash text,
  ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_name_format;
ALTER TABLE users
  ADD CONSTRAINT users_name_format
  CHECK (name IS NULL OR (char_length(trim(name)) BETWEEN 2 AND 100));

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_home_area_format;
ALTER TABLE users
  ADD CONSTRAINT users_home_area_format
  CHECK (home_area IS NULL OR (char_length(trim(home_area)) BETWEEN 2 AND 160));

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_consent_consistency;
ALTER TABLE users
  ADD CONSTRAINT users_consent_consistency
  CHECK ((consent_at IS NULL AND consent_policy_version IS NULL)
      OR (consent_at IS NOT NULL AND consent_policy_version IS NOT NULL));

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_deleted_consistency;
ALTER TABLE users
  ADD CONSTRAINT users_deleted_consistency
  CHECK ((deleted_at IS NULL AND account_deleted_at IS NULL)
      OR (deleted_at IS NOT NULL AND account_deleted_at IS NOT NULL));

CREATE UNIQUE INDEX IF NOT EXISTS policy_versions_active_unique
  ON policy_versions(version);

INSERT INTO policy_versions (version, title, document_url, effective_at)
VALUES (
  'ndpa-2026-v1',
  'Chappi Nigeria Data Protection and Privacy Notice',
  NULL,
  now()
)
ON CONFLICT (version) DO NOTHING;

ALTER TABLE consent_records
  ADD COLUMN IF NOT EXISTS policy_document_url text,
  ADD COLUMN IF NOT EXISTS ip_hash text,
  ADD COLUMN IF NOT EXISTS withdrawn_at timestamptz;

CREATE INDEX IF NOT EXISTS users_deleted_idx ON users(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS users_profile_completed_idx ON users(profile_completed_at) WHERE profile_completed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION create_shopper_ledger_account()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deleted_at IS NULL THEN
    IF NEW.name IS NOT NULL AND NEW.home_area IS NOT NULL AND NEW.profile_completed_at IS NULL THEN
      UPDATE users SET profile_completed_at = now() WHERE id = NEW.id;
    END IF;
    INSERT INTO ledger_accounts (account_type, owner_user_id, name)
    VALUES ('shopper', NEW.id, COALESCE(NULLIF(trim(NEW.name), ''), NEW.phone))
    ON CONFLICT (owner_user_id) WHERE owner_user_id IS NOT NULL DO NOTHING;
    UPDATE ledger_accounts
    SET name = COALESCE(NULLIF(trim(NEW.name), ''), NEW.phone)
    WHERE account_type = 'shopper' AND owner_user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_create_ledger_account ON users;
CREATE TRIGGER users_create_ledger_account
AFTER INSERT OR UPDATE OF name, deleted_at ON users
FOR EACH ROW EXECUTE FUNCTION create_shopper_ledger_account();

CREATE OR REPLACE FUNCTION require_profile_on_consent()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.consent_at IS NOT NULL
     AND (NEW.name IS NULL OR char_length(trim(NEW.name)) < 2
          OR NEW.home_area IS NULL OR char_length(trim(NEW.home_area)) < 2) THEN
    RAISE EXCEPTION 'Name and home area are required before consent';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS users_require_profile_on_consent ON users;
CREATE TRIGGER users_require_profile_on_consent
BEFORE INSERT OR UPDATE OF consent_at, name, home_area ON users
FOR EACH ROW EXECUTE FUNCTION require_profile_on_consent();

UPDATE users
SET profile_completed_at = now()
WHERE deleted_at IS NULL
  AND name IS NOT NULL
  AND home_area IS NOT NULL
  AND profile_completed_at IS NULL;

INSERT INTO ledger_accounts (account_type, owner_user_id, name)
SELECT 'shopper', id, COALESCE(NULLIF(trim(name), ''), phone)
FROM users WHERE deleted_at IS NULL
ON CONFLICT (owner_user_id) WHERE owner_user_id IS NOT NULL DO NOTHING;
