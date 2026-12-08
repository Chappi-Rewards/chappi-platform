-- 0022 Catalogue: who asked for a brand claim, why ops turned one down, and the ledger
-- transaction that charged its fee.

alter table catalogue.brand_claims
  add column requested_by    uuid,                -- identity.users(id)
  add column reason          text,
  add column fee_transaction_id uuid;             -- ledger.transactions(id)
alter table catalogue.brand_claims add constraint brand_claims_rejection_reason_check
  check (status <> 'rejected' or reason is not null);
alter table catalogue.brand_claims add constraint brand_claims_fee_check
  check (status <> 'approved' or fee_transaction_id is not null);
create unique index brand_claims_one_request on catalogue.brand_claims (brand_id, product_id) where status = 'requested';
