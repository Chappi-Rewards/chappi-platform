-- Apply whole-point conversion without altering previously posted entries.
CREATE TABLE IF NOT EXISTS legacy_points_rounding (
  user_id bigint PRIMARY KEY REFERENCES users(id),
  opening_entry_id bigint NOT NULL UNIQUE REFERENCES ledger_entries_v2(id),
  adjustment_entry_id bigint UNIQUE REFERENCES ledger_entries_v2(id),
  adjustment_kobo bigint NOT NULL CHECK (adjustment_kobo BETWEEN 0 AND 99),
  notified_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((adjustment_kobo = 0) = (adjustment_entry_id IS NULL))
);

DO $$
DECLARE
  conversion record;
  original ledger_entries_v2%ROWTYPE;
  adjustment bigint;
  adjustment_id bigint;
BEGIN
  FOR conversion IN
    SELECT c.* FROM legacy_points_conversions c
    WHERE c.opening_kobo > 0
      AND NOT EXISTS (SELECT 1 FROM legacy_points_rounding r WHERE r.user_id = c.user_id)
    ORDER BY c.user_id
  LOOP
    SELECT l.* INTO STRICT original
    FROM ledger_entries_v2 l
    JOIN ledger_accounts a ON a.id = l.credit_account_id
    WHERE l.source_type = 'opening'
      AND l.source_id = 'legacy:' || conversion.user_id::text
      AND a.owner_user_id = conversion.user_id AND a.account_type = 'shopper';

    IF original.amount_kobo <> conversion.opening_kobo
       OR original.funder_type <> 'chappi_launch'
       OR original.expires_at IS NULL THEN
      RAISE EXCEPTION 'Legacy opening entry for user % requires reconciliation', conversion.user_id;
    END IF;

    adjustment := (100 - conversion.opening_kobo % 100) % 100;
    adjustment_id := NULL;
    IF adjustment > 0 THEN
      INSERT INTO ledger_entries_v2 (
        debit_account_id, credit_account_id, amount_kobo, source_type,
        source_id, funder_type, funder_id, expires_at, idempotency_key
      ) VALUES (
        original.debit_account_id, original.credit_account_id, adjustment, 'opening',
        'legacy-rounding:' || conversion.user_id::text, 'chappi_launch', original.funder_id,
        original.expires_at, 'legacy-rounding:' || conversion.user_id::text
      ) RETURNING id INTO adjustment_id;
    END IF;

    INSERT INTO notifications (user_id, title, message)
    VALUES (conversion.user_id, 'Your points have changed',
      'Your old points were converted at 10 old points to 1 new point and rounded up. One point is now worth one naira. Your converted points expire 12 months after conversion.');

    INSERT INTO legacy_points_rounding (user_id, opening_entry_id, adjustment_entry_id, adjustment_kobo)
    VALUES (conversion.user_id, original.id, adjustment_id, adjustment);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION prevent_ledger_entry_changes()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ledger entries are append-only' USING ERRCODE = 'integrity_constraint_violation';
END;
$$;

DROP TRIGGER IF EXISTS ledger_entries_v2_append_only ON ledger_entries_v2;
CREATE TRIGGER ledger_entries_v2_append_only BEFORE UPDATE OR DELETE ON ledger_entries_v2
FOR EACH ROW EXECUTE FUNCTION prevent_ledger_entry_changes();
