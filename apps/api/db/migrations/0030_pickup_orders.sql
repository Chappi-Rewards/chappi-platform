-- 0030 Pickup orders (T19)
-- The shopper app's order ID makes a resend the same order; each line keeps the name it was
-- sold under; the payment is held until handover and refunded on cancel. Cancel reasons follow
-- the API contract.

alter table orders.orders add column client_order_id text;
alter table orders.orders add constraint orders_client_order_id_check
  check (client_order_id is null or length(client_order_id) between 8 and 64);
create unique index orders_one_per_client_id on orders.orders (customer_user_id, client_order_id)
  where client_order_id is not null;

alter table orders.orders add column payment_status text not null default 'held';
alter table orders.orders add constraint orders_payment_status_check
  check (payment_status in ('held', 'released', 'refunded'));
-- Released only at handover, refunded only on cancel.
alter table orders.orders add constraint orders_payment_follows_status_check
  check ((payment_status = 'released') = (status = 'handed_over')
     and (payment_status = 'refunded') = (status in ('cancelled', 'refunded')));

alter table orders.orders drop constraint orders_cancel_reason_check;
alter table orders.orders add constraint orders_cancel_reason_check
  check (cancel_reason in ('not_accepted_in_time', 'merchant_declined', 'shopper_cancelled',
    'delivery_failed', 'out_of_stock', 'shop_closed', 'shopper_request', 'other'));

alter table orders.order_lines add column name text;
alter table orders.order_lines alter column name set not null;
alter table orders.order_lines add constraint order_lines_name_check check (length(name) > 0);

-- A sale made at an order's handover was paid through Chappi when the order was placed.
alter table verification.sales drop constraint sales_payment_source_check;
alter table verification.sales add constraint sales_payment_source_check
  check (payment_source in ('terminal', 'transfer', 'order'));
alter table verification.sales add constraint sales_order_payment_check
  check ((payment_source = 'order') = (channel = 'online'));
