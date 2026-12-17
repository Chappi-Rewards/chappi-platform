-- 0036 Restock routing (T15)
-- A distributor serves stores it is linked to (by its reps at onboarding, or by ops) in its
-- cities. A store's resend of the same order is the same order. The store confirms what it
-- received; a short delivery is 'disputed'. The 1% routing fee is charged to the distributor on
-- the value received, never on an undelivered order.

alter table supply.suppliers add column cities text[] not null default '{}';
alter table supply.suppliers add constraint suppliers_cities_check check (cities <@ array['abuja', 'kaduna', 'kano']::text[]);
alter table supply.suppliers add column categories text[] not null default '{}';

create table supply.supplier_reps (
  id          uuid primary key default platform.uuid_v7(),
  supplier_id uuid not null references supply.suppliers (id),
  name        text not null check (length(trim(name)) > 0),
  user_id     uuid,                               -- identity.users(id)
  created_at  timestamptz not null default now()
);

create table supply.supplier_stores (
  supplier_id uuid not null references supply.suppliers (id),
  store_id    uuid not null,                      -- offers.stores(id)
  rep_id      uuid references supply.supplier_reps (id),
  linked_at   timestamptz not null default now(),
  primary key (supplier_id, store_id)
);
create index supplier_stores_store_idx on supply.supplier_stores (store_id);

alter table supply.restock_orders add column client_order_id text;
alter table supply.restock_orders add constraint restock_orders_client_order_id_check
  check (client_order_id is null or length(client_order_id) between 8 and 64);
create unique index restock_orders_one_per_client_id on supply.restock_orders (store_id, client_order_id)
  where client_order_id is not null;
alter table supply.restock_orders add column payment text not null default 'pay_on_delivery';
alter table supply.restock_orders add constraint restock_orders_payment_check check (payment in ('pay_on_delivery', 'stock_credit'));
alter table supply.restock_orders add column decline_reason text;
alter table supply.restock_orders add column delivered_kobo bigint;

alter table supply.restock_orders drop constraint restock_orders_status_check;
alter table supply.restock_orders add constraint restock_orders_status_check
  check (status in ('placed', 'accepted', 'declined', 'dispatched', 'delivered', 'disputed', 'cancelled'));
alter table supply.restock_orders drop constraint routing_fee_only_when_delivered;
alter table supply.restock_orders add constraint routing_fee_only_when_delivered check (
  (routing_fee_transaction_id is null and routing_fee_kobo is null) or status in ('delivered', 'disputed'));
alter table supply.restock_orders drop constraint restock_orders_check;
alter table supply.restock_orders add constraint restock_orders_check
  check ((status in ('delivered', 'disputed')) = (delivered_confirmed_at is not null)
     and (status in ('delivered', 'disputed')) = (delivered_kobo is not null)
     and (status = 'declined') = (decline_reason is not null)
     and (delivered_kobo is null or delivered_kobo between 0 and total_kobo));

alter table supply.restock_lines add column received_quantity int;
alter table supply.restock_lines add constraint restock_lines_received_check
  check (received_quantity is null or received_quantity between 0 and quantity);
