-- 0006 Ledger
-- Double-entry bookkeeping for points, fees, bonuses, wallets and payouts.
-- The database itself refuses an unbalanced transaction, an edited entry,
-- a second reversal, or a merchant fee above the cap.
--
-- Sign convention: amount_kobo > 0 is a debit, < 0 is a credit.
-- Every transaction's entries sum to zero. 1 point = N1 = 100 kobo.

create table ledger.accounts (
  id          uuid primary key default platform.uuid_v7(),
  owner_type  text not null check (owner_type in ('shopper', 'merchant', 'brand', 'supplier', 'chappi', 'partner')),
  owner_id    uuid,                               -- identity.users, offers.stores, catalogue.brands, supply.suppliers
  purpose     text not null check (purpose in (
                'points_merchant_funded', 'points_brand_funded', 'points_launch_funded',
                'merchant_payable', 'merchant_bonus_held', 'brand_wallet', 'supplier_payable',
                'cash_at_partner', 'partner_float', 'clearing',
                'revenue', 'cap_rebate', 'launch_budget')),
  revenue_line text check (revenue_line in (
                'rewards_fee', 'order_commission', 'collections', 'bills_airtime', 'restock_routing',
                'catalogue_claim', 'verified_buyer_fee', 'campaign_setup', 'promoted_listings',
                'pro_plan', 'sellout_reports', 'credit_referral', 'supply_margin')),
  normal_side text not null check (normal_side in ('debit', 'credit')),
  created_at  timestamptz not null default now(),
  check ((purpose = 'revenue') = (revenue_line is not null)),
  check (owner_type <> 'chappi' or owner_id is null),
  check (owner_type = 'chappi' or owner_type = 'partner' or owner_id is not null)
);
create unique index accounts_identity_uq on ledger.accounts
  (owner_type, coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), purpose, coalesce(revenue_line, ''));
comment on table ledger.accounts is 'One account per party and purpose, plus one Chappi revenue account per revenue line.';

create table ledger.fee_schedules (
  id         uuid primary key default platform.uuid_v7(),
  line       text not null,                       -- a revenue line
  version    int  not null check (version > 0),
  rate_bps   int  check (rate_bps between 0 and 10000),
  flat_kobo  bigint check (flat_kobo >= 0),
  valid_from timestamptz not null,
  valid_to   timestamptz,
  check (rate_bps is not null or flat_kobo is not null),
  check (valid_to is null or valid_to > valid_from),
  unique (line, version),
  exclude using gist (line with =, tstzrange(valid_from, coalesce(valid_to, 'infinity')) with &&)
);
comment on table ledger.fee_schedules is 'Versioned prices, loaded from params.ts; two versions of one line can never overlap in time.';

create table ledger.transactions (
  id              uuid primary key default platform.uuid_v7(),
  kind            text not null check (kind in (
                    'sale_rewards', 'campaign_reward', 'verified_buyer_fee', 'fee', 'collection',
                    'payout', 'redemption', 'bill_purchase', 'routing_fee', 'wallet_funding',
                    'wallet_refund', 'bonus_release', 'clawback', 'credit_repayment', 'credit_referral',
                    'points_expiry', 'migration', 'reversal', 'adjustment')),
  idempotency_key text not null unique,
  source_type     text,
  source_id       uuid,
  source_event_id uuid,
  reverses_id     uuid unique references ledger.transactions (id),   -- a transaction is reversed at most once
  memo            text,
  occurred_at     timestamptz not null,
  posted_at       timestamptz not null default now(),
  check ((kind = 'reversal') = (reverses_id is not null)),
  check (reverses_id is null or reverses_id <> id)
);
create index transactions_source_idx on ledger.transactions (source_type, source_id);
create trigger transactions_append_only before update or delete on ledger.transactions
  for each row execute function platform.forbid_change();

create table ledger.entries (
  id              uuid primary key default platform.uuid_v7(),
  transaction_id  uuid not null references ledger.transactions (id),
  account_id      uuid not null references ledger.accounts (id),
  amount_kobo     bigint not null check (amount_kobo <> 0),
  fee_schedule_id uuid references ledger.fee_schedules (id),
  created_at      timestamptz not null default now()
);
create index entries_transaction_idx on ledger.entries (transaction_id);
create index entries_account_idx on ledger.entries (account_id, created_at);
create trigger entries_append_only before update or delete on ledger.entries
  for each row execute function platform.forbid_change();

-- Balanced at commit: checked once per transaction when the database transaction ends.
create or replace function ledger.check_balanced() returns trigger
language plpgsql as $$
declare total bigint; n int;
begin
  select coalesce(sum(amount_kobo), 0), count(*) into total, n
    from ledger.entries where transaction_id = new.transaction_id;
  if total <> 0 or n < 2 then
    raise exception 'ledger transaction % is unbalanced (sum %, % entries)', new.transaction_id, total, n
      using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger entries_balanced after insert on ledger.entries
  deferrable initially deferred
  for each row execute function ledger.check_balanced();

-- Running balances, kept by trigger so reads never sum the whole history.
create table ledger.balances (
  account_id   uuid primary key references ledger.accounts (id),
  balance_kobo bigint not null default 0,
  updated_at   timestamptz not null default now()
);
create or replace function ledger.apply_entry() returns trigger
language plpgsql as $$
begin
  insert into ledger.balances (account_id, balance_kobo, updated_at)
       values (new.account_id, new.amount_kobo, now())
  on conflict (account_id) do update
       set balance_kobo = ledger.balances.balance_kobo + excluded.balance_kobo,
           updated_at   = now();
  return new;
end $$;
create trigger entries_apply after insert on ledger.entries
  for each row execute function ledger.apply_entry();

-- Points are tracked in lots, so expiry and funder are known for every point.
create table ledger.point_lots (
  id                    uuid primary key default platform.uuid_v7(),
  shopper_user_id       uuid not null,            -- identity.users(id)
  account_id            uuid not null references ledger.accounts (id),
  funder_type           text not null check (funder_type in ('merchant', 'brand', 'chappi_launch')),
  funder_id             uuid,                     -- store or brand; null for the launch budget
  source_transaction_id uuid not null references ledger.transactions (id),
  points_initial        bigint not null check (points_initial > 0),
  points_remaining      bigint not null check (points_remaining >= 0),
  earned_at             timestamptz not null,
  expires_at            timestamptz not null,
  check (points_remaining <= points_initial),
  check (expires_at > earned_at),
  check ((funder_type = 'chappi_launch') = (funder_id is null))
);
create index point_lots_spendable_idx on ledger.point_lots (shopper_user_id, earned_at) where points_remaining > 0;
create index point_lots_expiry_idx on ledger.point_lots (expires_at) where points_remaining > 0;

create table ledger.point_lot_consumptions (
  id             uuid primary key default platform.uuid_v7(),
  lot_id         uuid not null references ledger.point_lots (id),
  transaction_id uuid not null references ledger.transactions (id),
  points         bigint not null check (points > 0),
  consumed_at    timestamptz not null default now()
);
create trigger point_lot_consumptions_append_only before update or delete on ledger.point_lot_consumptions
  for each row execute function platform.forbid_change();

-- Merchant fee cap: total fees in a month never exceed 2.5% of the merchant's Chappi sales.
create table ledger.merchant_fee_months (
  store_id          uuid not null,                -- offers.stores(id)
  month             date not null check (extract(day from month) = 1),
  chappi_sales_kobo bigint not null default 0 check (chappi_sales_kobo >= 0),
  fees_charged_kobo bigint not null default 0 check (fees_charged_kobo >= 0),
  fees_rebated_kobo bigint not null default 0 check (fees_rebated_kobo >= 0),
  cap_bps           int    not null default 250 check (cap_bps between 0 and 10000),
  primary key (store_id, month),
  constraint merchant_fee_cap check (fees_charged_kobo * 10000 <= chappi_sales_kobo * cap_bps)
);
comment on constraint merchant_fee_cap on ledger.merchant_fee_months is
  'Revenue rule 3: fees beyond the cap are posted to the cap rebate account, never charged.';

create table ledger.statements (
  id           uuid primary key default platform.uuid_v7(),
  party_type   text not null check (party_type in ('merchant', 'brand', 'supplier')),
  party_id     uuid not null,
  kind         text not null check (kind in ('daily', 'monthly')),
  period_start date not null,
  period_end   date not null,
  totals       jsonb not null,
  document_url text,
  issued_at    timestamptz not null default now(),
  check (period_end >= period_start),
  unique (party_type, party_id, kind, period_start)
);

-- Hourly check: points outstanding must equal the funded cash held for them.
create table ledger.points_gap_checks (
  id                       uuid primary key default platform.uuid_v7(),
  checked_at               timestamptz not null default now(),
  points_outstanding_kobo  bigint not null,
  funded_cash_kobo         bigint not null,
  gap_kobo                 bigint generated always as (funded_cash_kobo - points_outstanding_kobo) stored
);

create or replace view ledger.points_outstanding as
  select a.purpose, -sum(b.balance_kobo) as outstanding_kobo   -- points accounts carry credit balances
    from ledger.accounts a join ledger.balances b on b.account_id = a.id
   where a.purpose like 'points\_%'
   group by a.purpose;

select platform.create_outbox('ledger');
