-- 0027 Fraud and risk: the rules' own history of verified sale lines (Fraud reads no other
-- module's tables), each check's details and payment flag, the store's first sale for its
-- baseline, and case actions: holds, and releases, claw-backs and suspensions that a second
-- person approves.

create table risk.sale_units (
  sale_id           uuid not null,                -- verification.sales(id)
  line_no           int  not null check (line_no > 0),
  store_id          uuid not null,
  shopper_id        uuid not null,
  product_id        uuid not null,
  units             int  not null check (units > 0),
  campaign_eligible boolean not null,
  sold_at           timestamptz not null,
  outcome           text not null check (outcome in ('clean', 'flagged')),
  primary key (sale_id, line_no)
);
create index sale_units_shopper_idx on risk.sale_units (shopper_id, sold_at)
  include (store_id, product_id, units, outcome, campaign_eligible);
create index sale_units_store_idx on risk.sale_units (store_id, product_id, sold_at) include (units, outcome);
create trigger sale_units_append_only before update or delete on risk.sale_units
  for each row execute function platform.forbid_change();

alter table risk.sale_checks
  add column store_id          uuid,
  add column details           jsonb not null default '[]' check (jsonb_typeof(details) = 'array'),
  add column payment_confirmed boolean not null default false;
create index sale_checks_store_idx on risk.sale_checks (store_id, checked_at);

create table risk.store_firsts (
  store_id             uuid primary key,
  first_sale_at        timestamptz not null,
  baseline_computed_at timestamptz
);

create table risk.case_actions (
  id            uuid primary key default platform.uuid_v7(),
  case_id       uuid not null references risk.cases (id),
  action        text not null check (action in ('hold', 'release_hold', 'clawback', 'suspend')),
  amount_kobo   bigint check (amount_kobo > 0),
  note          text not null check (length(note) >= 3),
  requested_by  uuid not null,                    -- identity.users(id)
  requested_at  timestamptz not null default now(),
  outcome       text not null default 'pending' check (outcome in ('pending', 'done', 'rejected')),
  decided_by    uuid,                             -- identity.users(id); none for a hold
  decided_at    timestamptz,
  decision_note text,
  check ((outcome = 'pending') = (decided_at is null)),
  check (action <> 'hold' or outcome = 'done'),
  check (action = 'hold' or outcome = 'pending' or (decided_by is not null and decided_by <> requested_by)),
  check ((action in ('hold', 'clawback')) = (amount_kobo is not null))
);
create unique index case_actions_one_pending on risk.case_actions (case_id) where outcome = 'pending';
create trigger case_actions_no_delete before delete on risk.case_actions
  for each row execute function platform.forbid_change();
