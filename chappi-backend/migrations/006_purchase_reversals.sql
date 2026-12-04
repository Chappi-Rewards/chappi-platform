ALTER TABLE purchases ADD COLUMN IF NOT EXISTS reversed_at timestamptz;
ALTER TABLE purchases ADD COLUMN IF NOT EXISTS reversal_ledger_entry_id bigint REFERENCES ledger_entries(id);
