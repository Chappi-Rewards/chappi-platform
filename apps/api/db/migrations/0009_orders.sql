-- 0009 Orders
-- Shopping lists, pickup and delivery orders with the 10-minute acceptance
-- window, order lines and delivery jobs.

create table orders.shopping_lists (
  id                 uuid primary key default platform.uuid_v7(),
  customer_user_id   uuid not null,               -- identity.users(id)
  name               text not null default 'My list',
  preferred_store_id uuid,                        -- offers.stores(id)
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  archived_at        timestamptz
);
create index shopping_lists_customer_idx on orders.shopping_lists (customer_user_id) where archived_at is null;
create trigger shopping_lists_updated before update on orders.shopping_lists
  for each row execute function platform.set_updated_at();

create table orders.shopping_list_lines (
  list_id    uuid not null references orders.shopping_lists (id) on delete cascade,
  product_id uuid not null,                       -- catalogue.products(id)
  quantity   int  not null check (quantity between 1 and 999),
  added_at   timestamptz not null default now(),
  primary key (list_id, product_id)
);
create index shopping_list_lines_product_idx on orders.shopping_list_lines (product_id, added_at);
comment on table orders.shopping_list_lines is 'Brands see list additions for their products only in aggregate, groups of 20 or more shoppers.';

create table orders.orders (
  id                 uuid primary key default platform.uuid_v7(),
  customer_user_id   uuid not null,               -- identity.users(id)
  store_id           uuid not null,               -- offers.stores(id)
  source             text not null check (source in ('basket', 'list')),
  list_id            uuid references orders.shopping_lists (id),
  fulfilment         text not null check (fulfilment in ('pickup', 'delivery')),
  status             text not null default 'placed' check (status in (
                       'placed', 'accepted', 'ready', 'handed_over', 'cancelled', 'refunded')),
  subtotal_kobo      bigint not null check (subtotal_kobo > 0),
  delivery_fee_kobo  bigint not null default 0 check (delivery_fee_kobo >= 0),
  total_kobo         bigint generated always as (subtotal_kobo + delivery_fee_kobo) stored,
  checkout_id        uuid,                        -- payments.checkouts(id)
  handover_code_hash bytea not null,
  placed_at          timestamptz not null default now(),
  accept_by          timestamptz not null,
  accepted_at        timestamptz,
  ready_at           timestamptz,
  handed_over_at     timestamptz,
  cancelled_at       timestamptz,
  cancel_reason      text check (cancel_reason in ('not_accepted_in_time', 'merchant_declined', 'shopper_cancelled', 'delivery_failed', 'out_of_stock')),
  sale_id            uuid,                        -- verification.sales(id), set at handover
  check ((source = 'list') = (list_id is not null)),
  check (fulfilment = 'delivery' or delivery_fee_kobo = 0),
  check (accept_by = placed_at + interval '10 minutes'),
  check (accepted_at is null or accepted_at <= accept_by),
  check ((status in ('cancelled', 'refunded')) = (cancelled_at is not null and cancel_reason is not null)),
  check ((status = 'handed_over') = (handed_over_at is not null and sale_id is not null))
);
create index orders_awaiting_idx on orders.orders (accept_by) where status = 'placed';
create index orders_store_idx on orders.orders (store_id, placed_at);
create index orders_customer_idx on orders.orders (customer_user_id, placed_at);

create table orders.order_lines (
  id              uuid primary key default platform.uuid_v7(),
  order_id        uuid not null references orders.orders (id),
  line_no         int  not null check (line_no between 1 and 200),
  offer_id        uuid not null,                  -- offers.offers(id)
  product_id      uuid not null,                  -- catalogue.products(id)
  quantity        int  not null check (quantity > 0),
  unit_price_kobo bigint not null check (unit_price_kobo > 0),
  unique (order_id, line_no)
);

create table orders.delivery_jobs (
  id          uuid primary key default platform.uuid_v7(),
  order_id    uuid not null unique references orders.orders (id),
  partner     text not null,
  partner_ref text unique,
  quote_kobo  bigint not null check (quote_kobo > 0),
  status      text not null default 'requested'
              check (status in ('requested', 'assigned', 'picked_up', 'delivered', 'failed', 'cancelled')),
  rider_name  text,
  proof_url   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger delivery_jobs_updated before update on orders.delivery_jobs
  for each row execute function platform.set_updated_at();

select platform.create_outbox('orders');
