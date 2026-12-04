-- T4: convert the prototype's 10-old-point currency to 1-point = N1.
-- Legacy 1.5-point check-ins are converted by a factor of 0.1 and remain
-- funded from the fixed Chappi launch budget.

INSERT INTO ledger_accounts (account_type, name)
SELECT 'chappi_launch', 'Chappi launch budget'
WHERE NOT EXISTS (
  SELECT 1 FROM ledger_accounts WHERE account_type = 'chappi_launch' AND name = 'Chappi launch budget'
);

CREATE TABLE IF NOT EXISTS legacy_points_conversions (
  user_id bigint PRIMARY KEY REFERENCES users(id),
  legacy_half_points bigint NOT NULL,
  opening_kobo bigint NOT NULL,
  converted_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE
  user_row record;
  launch_account bigint;
  shopper_account bigint;
  legacy_points bigint;
  opening_kobo bigint;
  existing_opening_kobo bigint;
  existing_opening_count bigint;
BEGIN
  SELECT id INTO launch_account FROM ledger_accounts
  WHERE account_type = 'chappi_launch' AND name = 'Chappi launch budget'
  ORDER BY id LIMIT 1;

  FOR user_row IN
    SELECT u.id FROM users u
    WHERE u.deleted_at IS NULL
  LOOP
    SELECT id INTO shopper_account
    FROM ledger_accounts
    WHERE account_type = 'shopper' AND owner_user_id = user_row.id;

    IF shopper_account IS NULL THEN
      INSERT INTO ledger_accounts (account_type, owner_user_id, name)
      SELECT 'shopper', user_row.id, COALESCE(name, phone)
      FROM users WHERE id = user_row.id
      RETURNING id INTO shopper_account;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM legacy_points_conversions WHERE user_id = user_row.id) THEN
      SELECT COALESCE(SUM(half_points), 0) INTO legacy_points
      FROM ledger_entries
      WHERE user_id = user_row.id;

      IF legacy_points < 0 THEN
        RAISE EXCEPTION 'Cannot convert negative legacy points for user % without reconciliation', user_row.id;
      END IF;
      opening_kobo := legacy_points * 5;

      SELECT COUNT(*), COALESCE(SUM(amount_kobo), 0)
        INTO existing_opening_count, existing_opening_kobo
        FROM ledger_entries_v2
        WHERE source_type = 'opening' AND source_id = 'legacy:' || user_row.id::text
          AND credit_account_id = shopper_account;
      IF existing_opening_count > 1 OR
         (existing_opening_count = 1 AND existing_opening_kobo <> opening_kobo) THEN
        RAISE EXCEPTION 'Existing legacy opening entry for user % requires reconciliation', user_row.id;
      END IF;

      IF opening_kobo > 0 AND existing_opening_count = 0 THEN
        INSERT INTO ledger_entries_v2 (
          debit_account_id, credit_account_id, amount_kobo,
          source_type, source_id, funder_type, funder_id,
          expires_at
        ) VALUES (
          launch_account, shopper_account, opening_kobo,
          'opening', 'legacy:' || user_row.id::text,
          'chappi_launch', 'launch_budget',
          now() + interval '12 months'
        );
      END IF;
      INSERT INTO legacy_points_conversions (user_id, legacy_half_points, opening_kobo)
      VALUES (user_row.id, legacy_points, opening_kobo);
    END IF;
  END LOOP;
END;
$$;
