-- 0004 Offers and stock
-- Stores (independent and Chappi Stores), opening hours, one offer per
-- store and product, stock that only changes through movements, offline
-- sync batches, and Chappi Store shifts and daily results.

create table offers.stores (
  id                    uuid primary key default platform.uuid_v7(),
  owner_user_id         uuid not null,            -- identity.users(id)
  name                  text not null,
  store_type            text not null default 'independent'
                        check (store_type in ('independent', 'chappi_store')),
  shop_type             text not null check (shop_type in ('provisions', 'pharmacy', 'bukka', 'beauty', 'other')),
  location              extensions.geography(Point, 4326) not null,
  landmark              text,
  area_id               uuid,                     -- reference.areas(id)
  pickup_enabled        boolean not null default true,
  delivery_enabled      boolean not null default false,
  delivery_radius_m     int check (delivery_radius_m between 100 and 20000),
  plan                  text not null default 'basic' check (plan in ('basic', 'pro')),
  -- Merchant-funded points rate in basis points: default 1%, allowed 0.5% to 5%.
  points_rate_bps       int  not null default 100 check (points_rate_bps between 50 and 500),
  missed_confirmations  int  not null default 0 check (missed_confirmations >= 0),
  status                text not null default 'onboarding'
                        check (status in ('onboarding', 'active', 'suspended', 'closed')),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (not delivery_enabled or delivery_radius_m is not null)
);
create index stores_location_gix on offers.stores using gist (location);
create index stores_area_idx on offers.stores (area_id) where status = 'active';
create trigger stores_updated before update on offers.stores
  for each row execute function platform.set_updated_at();
comment on column offers.stores.store_type is
  'Ranking, fees, supply and campaigns must never read this column to favour a Chappi Store (rule 9).';

create table offers.store_hours (
  store_id uuid not null references offers.stores (id),
  weekday  int  not null check (weekday between 0 and 6),   -- 0 = Sunday
  opens    time not null,
  closes   time not null,
  primary key (store_id, weekday),
  check (closes > opens)
);

create table offers.offers (
  id                  uuid primary key default platform.uuid_v7(),
  store_id            uuid not null references offers.stores (id),
  product_id          uuid not null,              -- catalogue.products(id)
  price_kobo          bigint not null check (price_kobo > 0),
  stock_qty           int    not null default 0 check (stock_qty >= 0),
  low_stock_threshold int    not null default 0 check (low_stock_threshold >= 0),
  listed              boolean not null default true,
  hidden_reason       text check (hidden_reason in ('stale', 'missed_confirmations', 'merchant')),
  last_confirmed_at   timestamptz not null default now(),
  version             bigint not null default 1,  -- offline sync conflict detection
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (store_id, product_id),
  check (listed = (hidden_reason is null))
);
create index offers_product_listed_idx on offers.offers (product_id) where listed and stock_qty > 0;
create index offers_stale_idx on offers.offers (last_confirmed_at) where listed;
create trigger offers_updated before update on offers.offers
  for each row execute function platform.set_updated_at();

-- Stock changes only through movements. The trigger applies each movement to the offer.
create table offers.stock_movements (
  id          uuid primary key default platform.uuid_v7(),
  offer_id    uuid not null references offers.offers (id),
  delta       int  not null check (delta <> 0),
  reason      text not null check (reason in ('sale', 'order', 'restock', 'count', 'damage', 'return', 'adjustment')),
  source_ref  uuid,                               -- sale, order or restock id
  client_id   uuid unique,                        -- set by the phone for offline changes; a resend is ignored
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now()
);
create index stock_movements_offer_idx on offers.stock_movements (offer_id, occurred_at);
create trigger stock_movements_append_only before update or delete on offers.stock_movements
  for each row execute function platform.forbid_change();

create or replace function offers.apply_stock_movement() returns trigger
language plpgsql as $$
begin
  update offers.offers
     set stock_qty = stock_qty + new.delta,
         version   = version + 1,
         last_confirmed_at = case when new.reason in ('count', 'restock') then now() else last_confirmed_at end
   where id = new.offer_id;
  -- stock_qty >= 0 is enforced by the offers check constraint
  return new;
end $$;
create trigger stock_movements_apply after insert on offers.stock_movements
  for each row execute function offers.apply_stock_movement();

create table offers.sync_batches (
  id              uuid primary key default platform.uuid_v7(),
  store_id        uuid not null references offers.stores (id),
  device_id       uuid not null,                  -- identity.devices(id)
  client_batch_id uuid not null unique,
  changes         int  not null check (changes >= 0),
  conflicts       int  not null default 0 check (conflicts >= 0),
  received_at     timestamptz not null default now()
);

-- Chappi Stores: shifts and daily four-wall results.
create table offers.store_shifts (
  id                 uuid primary key default platform.uuid_v7(),
  store_id           uuid not null references offers.stores (id),
  opened_by          uuid not null,               -- identity.users(id)
  opened_at          timestamptz not null default now(),
  closed_by          uuid,
  closed_at          timestamptz,
  cash_expected_kobo bigint check (cash_expected_kobo >= 0),
  cash_counted_kobo  bigint check (cash_counted_kobo >= 0),
  variance_kobo      bigint generated always as (cash_counted_kobo - cash_expected_kobo) stored,
  check ((closed_at is null) = (closed_by is null)),
  check (closed_at is null or (cash_expected_kobo is not null and cash_counted_kobo is not null))
);
create unique index store_shifts_one_open on offers.store_shifts (store_id) where closed_at is null;

create or replace function offers.only_chappi_store() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from offers.stores where id = new.store_id and store_type = 'chappi_store') then
    raise exception 'store % is not a Chappi Store', new.store_id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger store_shifts_chappi_only before insert on offers.store_shifts
  for each row execute function offers.only_chappi_store();

create table offers.store_daily_results (
  store_id            uuid not null references offers.stores (id),
  business_date       date not null,
  sales_kobo          bigint not null check (sales_kobo >= 0),
  gross_margin_kobo   bigint not null,
  running_costs_kobo  bigint not null check (running_costs_kobo >= 0),
  shrinkage_kobo      bigint not null default 0 check (shrinkage_kobo >= 0),
  four_wall_kobo      bigint generated always as (gross_margin_kobo - running_costs_kobo - shrinkage_kobo) stored,
  primary key (store_id, business_date)
);
create trigger store_daily_results_chappi_only before insert on offers.store_daily_results
  for each row execute function offers.only_chappi_store();

select platform.create_outbox('offers');
