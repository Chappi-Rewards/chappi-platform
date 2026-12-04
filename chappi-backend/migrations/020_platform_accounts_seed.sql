INSERT INTO ledger_accounts (account_type, name)
SELECT 'platform', 'Chappi platform redemption account'
WHERE NOT EXISTS (
  SELECT 1 FROM ledger_accounts
  WHERE account_type = 'platform' AND name = 'Chappi platform redemption account'
);

INSERT INTO ledger_accounts (account_type, name)
SELECT 'chappi_launch', 'Chappi launch budget'
WHERE NOT EXISTS (
  SELECT 1 FROM ledger_accounts
  WHERE account_type = 'chappi_launch' AND name = 'Chappi launch budget'
);

INSERT INTO redemption_partners (code, name, active)
VALUES ('vtpass', 'VTpass', false)
ON CONFLICT (code) DO NOTHING;
