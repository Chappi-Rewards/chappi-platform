-- Existing debits have no credit-lot allocation. Returning a balance for them
-- would silently misstate funds after an earned credit expires.
CREATE UNIQUE INDEX IF NOT EXISTS ledger_legacy_opening_unique
ON ledger_entries_v2 (source_id)
WHERE source_type = 'opening' AND source_id LIKE 'legacy:%';

CREATE OR REPLACE FUNCTION point_balance_kobo(p_user_id bigint)
RETURNS bigint LANGUAGE plpgsql STABLE AS $$
DECLARE
  balance bigint;
BEGIN
  IF EXISTS (
    SELECT 1 FROM ledger_entries_v2 l
    JOIN ledger_accounts a ON a.id = l.debit_account_id
    WHERE a.account_type = 'shopper' AND a.owner_user_id = p_user_id
  ) THEN
    RAISE EXCEPTION 'Points balance requires credit-lot reconciliation'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT COALESCE(SUM(l.amount_kobo), 0) INTO balance
  FROM ledger_entries_v2 l
  JOIN ledger_accounts a ON a.id = l.credit_account_id
  WHERE a.account_type = 'shopper' AND a.owner_user_id = p_user_id
    AND (l.expires_at IS NULL OR l.expires_at > now());
  RETURN balance;
END;
$$;

-- Do not create real-money activity until funding and lot allocation exist.
CREATE OR REPLACE FUNCTION block_unreconciled_ledger_writes()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source_type <> 'opening' THEN
    RAISE EXCEPTION 'Ledger transactions are unavailable pending funding and credit-lot reconciliation'
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ledger_safety_gate ON ledger_entries_v2;
CREATE TRIGGER ledger_safety_gate BEFORE INSERT ON ledger_entries_v2
FOR EACH ROW EXECUTE FUNCTION block_unreconciled_ledger_writes();
