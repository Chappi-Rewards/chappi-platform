-- 0037 Credit rail (T16)
-- A store's consent to share its Chappi sales history with the finance partner, its stock and
-- growth credit decisions, what it drew on stock credit for delivered restock orders, and what
-- each payout repaid (never more than CREDIT_REPAYMENT_MAX_PAYOUT_BPS of the payout).

create table credit.store_consents (
  id         uuid primary key default platform.uuid_v7(),
  store_id   uuid not null,                       -- offers.stores(id)
  given_by   uuid not null,                       -- identity.users(id)
  given_at   timestamptz not null default now()
);
create index store_consents_store_idx on credit.store_consents (store_id, given_at desc);

alter table credit.applications alter column consent_id drop not null;
comment on column credit.applications.consent_id is 'credit.store_consents(id)';
alter table credit.applications add column type text not null default 'stock';
alter table credit.applications add constraint applications_type_check check (type in ('stock', 'growth'));
alter table credit.applications add column product text not null default 'conventional';
alter table credit.applications add constraint applications_product_check check (product in ('conventional', 'non_interest'));
alter table credit.applications add column term_months int;
alter table credit.applications add column supplier_id uuid;          -- supply.suppliers(id)
alter table credit.applications add column decline_reason text;
alter table credit.applications add constraint applications_decision_check
  check ((status = 'declined') = (decline_reason is not null)
     and (status in ('submitted', 'declined') or approved_kobo is not null)
     and (type = 'growth' or (term_months is null and supplier_id is null))
     and (type = 'stock' or status <> 'approved' or (term_months > 0 and supplier_id is not null)));
create unique index applications_one_live_stock on credit.applications (store_id)
  where type = 'stock' and status in ('approved', 'disbursed');

create table credit.draws (
  id              uuid primary key default platform.uuid_v7(),
  application_id  uuid not null references credit.applications (id),
  store_id        uuid not null,
  restock_id      uuid not null unique,           -- supply.restock_orders(id)
  supplier_id     uuid not null,
  amount_kobo     bigint not null check (amount_kobo > 0),
  partner_ref     text,
  drawn_at        timestamptz not null default now()
);

create table credit.payout_repayments (
  id                    uuid primary key default platform.uuid_v7(),
  store_id              uuid not null,
  payout_line_id        uuid not null unique,     -- payments.payout_lines(id)
  amount_kobo           bigint not null check (amount_kobo > 0),
  ledger_transaction_id uuid not null,            -- ledger.transactions(id)
  repaid_at             timestamptz not null default now()
);
create trigger payout_repayments_append_only before update or delete on credit.payout_repayments
  for each row execute function platform.forbid_change();
