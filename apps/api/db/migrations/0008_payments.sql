-- 0008 Payments
-- Shop accounts at the payment partner, incoming collections, card
-- checkouts, payout runs and lines, payout bank accounts, settlement files
-- and reconciliation breaks.

create table payments.shop_accounts (
  id             uuid primary key default platform.uuid_v7(),
  store_id       uuid not null unique,            -- offers.stores(id)
  partner        text not null check (partner in ('monnify', 'paystack')),
  partner_ref    text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  bank_name      text not null,
  status         text not null default 'active' check (status in ('active', 'suspended', 'closed')),
  created_at     timestamptz not null default now(),
  unique (partner, partner_ref)
);

create table payments.collections (
  id                    uuid primary key default platform.uuid_v7(),
  store_id              uuid not null,            -- offers.stores(id)
  partner               text not null,
  partner_ref           text not null,
  amount_kobo           bigint not null check (amount_kobo > 0),
  payer_name_enc        bytea,
  payer_phone_hash      bytea,
  linked_sale_id        uuid,                     -- verification.sales(id)
  received_at           timestamptz not null,
  ledger_transaction_id uuid,                     -- ledger.transactions(id)
  created_at            timestamptz not null default now(),
  unique (partner, partner_ref)                   -- a repeated callback records once
);
create index collections_store_idx on payments.collections (store_id, received_at);

create table payments.checkouts (
  id          uuid primary key default platform.uuid_v7(),
  order_id    uuid,                               -- orders.orders(id)
  purpose     text not null check (purpose in ('order', 'wallet_funding', 'setup_fee', 'subscription')),
  payer_id    uuid not null,
  partner     text not null,
  partner_ref text,
  amount_kobo bigint not null check (amount_kobo > 0),
  status      text not null default 'initiated' check (status in ('initiated', 'paid', 'failed', 'refunded')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (partner, partner_ref)
);
create trigger checkouts_updated before update on payments.checkouts
  for each row execute function platform.set_updated_at();

create table payments.payout_accounts (
  id                 uuid primary key default platform.uuid_v7(),
  party_type         text not null check (party_type in ('merchant', 'supplier', 'brand')),
  party_id           uuid not null,
  bank_code          text not null,
  account_number_enc bytea not null,
  account_name       text not null,
  verified_at        timestamptz,
  created_at         timestamptz not null default now(),
  retired_at         timestamptz
);
create unique index payout_accounts_one_active on payments.payout_accounts (party_type, party_id) where retired_at is null;

create table payments.payout_runs (
  id            uuid primary key default platform.uuid_v7(),
  partner       text not null,
  business_date date not null,
  status        text not null default 'building'
                check (status in ('building', 'sent', 'settled', 'partial', 'failed')),
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  unique (partner, business_date)                 -- a run is never built twice for one day
);

create table payments.payout_lines (
  id                    uuid primary key default platform.uuid_v7(),
  run_id                uuid not null references payments.payout_runs (id),
  party_type            text not null check (party_type in ('merchant', 'supplier', 'brand')),
  party_id              uuid not null,
  payout_account_id     uuid not null references payments.payout_accounts (id),
  amount_kobo           bigint not null check (amount_kobo > 0),
  status                text not null default 'pending' check (status in ('pending', 'sent', 'settled', 'failed')),
  partner_ref           text unique,
  attempts              int not null default 0 check (attempts >= 0),
  ledger_transaction_id uuid,                     -- ledger.transactions(id)
  unique (run_id, party_type, party_id)
);

create table payments.settlement_files (
  id            uuid primary key default platform.uuid_v7(),
  partner       text not null,
  business_date date not null,
  file_url      text not null,
  imported_at   timestamptz not null default now(),
  unique (partner, business_date)
);

create table payments.settlement_lines (
  id           uuid primary key default platform.uuid_v7(),
  file_id      uuid not null references payments.settlement_files (id),
  partner_ref  text not null,
  kind         text not null check (kind in ('collection', 'card', 'payout', 'fee', 'refund')),
  amount_kobo  bigint not null,
  matched      boolean not null default false,
  unique (file_id, partner_ref, kind)
);

create table payments.reconciliation_breaks (
  id            uuid primary key default platform.uuid_v7(),
  partner       text not null,
  business_date date not null,
  kind          text not null check (kind in ('missing_in_ledger', 'missing_at_partner', 'amount_mismatch')),
  reference     text not null,
  expected_kobo bigint,
  actual_kobo   bigint,
  status        text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by   uuid,                             -- identity.users(id)
  resolved_at   timestamptz,
  note          text,
  created_at    timestamptz not null default now(),
  check ((status = 'resolved') = (resolved_at is not null and resolved_by is not null and note is not null))
);
create index breaks_open_idx on payments.reconciliation_breaks (business_date) where status = 'open';

select platform.create_outbox('payments');
