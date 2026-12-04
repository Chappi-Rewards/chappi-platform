-- 0007 Campaigns
-- Brand campaigns, their products, areas and opted-in stores, verified
-- buyer-days (one fee per shopper per campaign per day) and rewards with
-- the 7-day merchant bonus hold.

create table campaigns.campaigns (
  id                           uuid primary key default platform.uuid_v7(),
  brand_id                     uuid not null,     -- catalogue.brands(id)
  name                         text not null,
  type                         text not null check (type in (
                                 'points_on_purchase', 'instant_discount', 'bundle', 'trial',
                                 'repeat_purchase', 'sell_through_target', 'stocking', 'display')),
  status                       text not null default 'draft'
                               check (status in ('draft', 'scheduled', 'live', 'paused', 'ended', 'cancelled')),
  starts_at                    timestamptz not null,
  ends_at                      timestamptz not null,
  budget_kobo                  bigint not null check (budget_kobo > 0),
  wallet_account_id            uuid,              -- ledger.accounts(id), purpose brand_wallet
  shopper_points_per_unit      int    not null default 0 check (shopper_points_per_unit >= 0),
  merchant_bonus_kobo_per_unit bigint not null default 0 check (merchant_bonus_kobo_per_unit >= 0),
  expected_units_per_buyer_day numeric(4, 2) not null default 1.50 check (expected_units_per_buyer_day >= 1),
  buyer_fee_kobo               bigint not null default 8000  check (buyer_fee_kobo >= 0),     -- N80
  setup_fee_kobo               bigint not null default 25000000 check (setup_fee_kobo >= 0),  -- N250,000
  min_reward_per_buyer_day_kobo bigint not null default 12000,                               -- N120
  fccpc_certificate_ref        text,
  fccpc_certificate_url        text,
  created_by                   uuid not null,     -- identity.users(id)
  created_at                   timestamptz not null default now(),
  updated_at                   timestamptz not null default now(),
  check (ends_at > starts_at),
  -- No campaign is announced or run without an FCCPC registration.
  constraint campaign_needs_fccpc check (
    status not in ('scheduled', 'live', 'paused') or (fccpc_certificate_ref is not null and wallet_account_id is not null)),
  -- Revenue rule 4: rewards stay at 60% or more of spend (at least N120 per expected buyer-day).
  constraint campaign_minimum_reward check (
    type in ('sell_through_target', 'stocking', 'display') or
    (shopper_points_per_unit * 100 + merchant_bonus_kobo_per_unit) * expected_units_per_buyer_day
      >= min_reward_per_buyer_day_kobo)
);
create index campaigns_live_idx on campaigns.campaigns (starts_at, ends_at) where status = 'live';
create trigger campaigns_updated before update on campaigns.campaigns
  for each row execute function platform.set_updated_at();

create table campaigns.campaign_products (
  campaign_id uuid not null references campaigns.campaigns (id),
  product_id  uuid not null,                      -- catalogue.products(id), must be campaign-eligible
  primary key (campaign_id, product_id)
);
create index campaign_products_product_idx on campaigns.campaign_products (product_id);

create table campaigns.campaign_areas (
  campaign_id uuid not null references campaigns.campaigns (id),
  area_id     uuid not null,                      -- reference.areas(id)
  primary key (campaign_id, area_id)
);

create table campaigns.campaign_stores (
  campaign_id  uuid not null references campaigns.campaigns (id),
  store_id     uuid not null,                     -- offers.stores(id)
  invited_at   timestamptz not null default now(),
  opted_in_at  timestamptz,
  opted_out_at timestamptz,
  primary key (campaign_id, store_id),
  check (opted_out_at is null or opted_in_at is not null)
);

-- One verified buyer per campaign per Lagos day. The primary key is the fee rule.
create table campaigns.buyer_days (
  campaign_id        uuid not null references campaigns.campaigns (id),
  customer_user_id   uuid not null,               -- identity.users(id)
  business_date      date not null,
  first_sale_id      uuid not null,               -- verification.sales(id)
  units              int  not null check (units > 0),
  fee_kobo           bigint not null check (fee_kobo >= 0),
  fee_transaction_id uuid,                        -- ledger.transactions(id)
  created_at         timestamptz not null default now(),
  primary key (campaign_id, customer_user_id, business_date)
);
create index buyer_days_date_idx on campaigns.buyer_days (business_date);

create table campaigns.rewards (
  id                    uuid primary key default platform.uuid_v7(),
  campaign_id           uuid not null references campaigns.campaigns (id),
  sale_id               uuid not null,            -- verification.sales(id)
  product_id            uuid not null,
  store_id              uuid not null,
  customer_user_id      uuid not null,
  units                 int  not null check (units > 0),
  shopper_points        bigint not null check (shopper_points >= 0),
  merchant_bonus_kobo   bigint not null check (merchant_bonus_kobo >= 0),
  status                text not null default 'held'
                        check (status in ('held', 'released', 'clawed_back')),
  hold_until            timestamptz not null,
  ledger_transaction_id uuid,                     -- ledger.transactions(id)
  decided_at            timestamptz,
  created_at            timestamptz not null default now(),
  unique (campaign_id, sale_id, product_id),
  check ((status = 'held') = (decided_at is null))
);
create index rewards_release_idx on campaigns.rewards (hold_until) where status = 'held';

select platform.create_outbox('campaigns');
