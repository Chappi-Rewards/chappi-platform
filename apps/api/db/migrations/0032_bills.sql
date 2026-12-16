-- 0032 Bills and airtime (T13)
-- The app's own purchase ID makes a resend the same purchase, per buyer or per store; the
-- biller is named by the aggregator's product ID. A purchase that the aggregator refused is
-- 'failed' and nothing was spent.

alter table bills.purchases add column client_purchase_id text;
alter table bills.purchases add constraint purchases_client_purchase_id_check
  check (client_purchase_id is null or length(client_purchase_id) between 8 and 64);
create unique index purchases_one_per_buyer_client_id on bills.purchases (buyer_user_id, client_purchase_id)
  where client_purchase_id is not null and sold_by_store_id is null;
create unique index purchases_one_per_store_client_id on bills.purchases (sold_by_store_id, client_purchase_id)
  where client_purchase_id is not null and sold_by_store_id is not null;

alter table bills.purchases add column biller_id text;
alter table bills.purchases add column points_used int not null default 0;
alter table bills.purchases add constraint purchases_points_check
  check (points_used >= 0 and (paid_with = 'points' or points_used = 0)
     and (status <> 'failed' or points_used = 0));

alter table bills.purchases drop constraint purchases_paid_with_check;
alter table bills.purchases add constraint purchases_paid_with_check
  check (paid_with in ('cash', 'transfer', 'points', 'store_payout'));
