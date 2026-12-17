-- Invariant tests. Each block proves one rule the database must enforce.
-- Run with tests/run.sh against a freshly migrated database. Everything rolls back.
\set ON_ERROR_STOP 1
begin;

create schema test_helpers;
create function test_helpers.expect_error(stmt text, expected_state text, label text) returns void
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = expected_state then
      raise notice 'PASS  %', label;
      return;
    end if;
    raise exception 'FAIL  % : expected % got % (%)', label, expected_state, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL  % : statement succeeded but should have failed', label;
end $$;
create function test_helpers.ok(cond boolean, label text) returns void
language plpgsql as $$
begin
  if not cond then raise exception 'FAIL  %', label; end if;
  raise notice 'PASS  %', label;
end $$;

-- ------------------------------------------------------------ fixtures
create temp table fx as
select platform.uuid_v7() as shopper, platform.uuid_v7() as owner, platform.uuid_v7() as store,
       platform.uuid_v7() as product, platform.uuid_v7() as brand, platform.uuid_v7() as sale;

insert into offers.stores (id, owner_user_id, name, shop_type, location)
  select store, owner, 'Mama Tee Provisions', 'provisions',
         extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography from fx;
insert into offers.offers (store_id, product_id, price_kobo, stock_qty)
  select store, product, 150000, 10 from fx;

-- ------------------------------------------------------------- ledger
do $$
declare a_shop uuid; a_merch uuid; a_rev uuid; t uuid; s uuid := (select shopper from fx); st uuid := (select store from fx);
begin
  insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values ('shopper', s, 'points_merchant_funded', 'credit') returning id into a_shop;
  insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values ('merchant', st, 'merchant_payable', 'credit') returning id into a_merch;
  select id into a_rev from ledger.accounts where purpose = 'revenue' and revenue_line = 'rewards_fee';

  -- balanced: merchant funds N15 of points and pays N7.50 fee
  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('sale_rewards', 'k-balanced', now()) returning id into t;
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values
    (t, a_merch, 2250), (t, a_shop, -1500), (t, a_rev, -750);
  set constraints all immediate;
  perform test_helpers.ok((select balance_kobo from ledger.balances where account_id = a_shop) = -1500,
    'ledger: running balance kept by trigger');
  set constraints all deferred;
end $$;

-- unbalanced transaction is refused at commit (forced immediate here)
do $$
declare t uuid; a uuid := (select id from ledger.accounts where purpose = 'cap_rebate');
begin
  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('adjustment', 'k-unbalanced', now()) returning id into t;
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, a, 100);
    set constraints all immediate;
    raise exception 'FAIL  ledger: unbalanced transaction accepted';
  exception when check_violation then
    raise notice 'PASS  ledger: unbalanced transaction refused';
  end;
end $$;
set constraints all deferred;

do $$ begin
  begin
    update ledger.entries set amount_kobo = 1;
    raise exception 'FAIL  ledger: entry edited';
  exception when restrict_violation then raise notice 'PASS  ledger: entries are append-only';
  end;
  begin
    delete from ledger.transactions;
    raise exception 'FAIL  ledger: transaction deleted';
  exception when restrict_violation then raise notice 'PASS  ledger: transactions are append-only';
  end;
end $$;

select test_helpers.expect_error(
  $$insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('fee', 'k-balanced', now())$$,
  '23505', 'ledger: idempotency key posts once');

do $$
declare orig uuid := (select id from ledger.transactions where idempotency_key = 'k-balanced'); r uuid;
begin
  insert into ledger.transactions (kind, idempotency_key, occurred_at, reverses_id) values ('reversal', 'k-rev-1', now(), orig) returning id into r;
  insert into ledger.entries (transaction_id, account_id, amount_kobo)
    select r, account_id, -amount_kobo from ledger.entries where transaction_id = orig;
  set constraints all immediate;
  perform test_helpers.ok(true, 'ledger: a reversal that mirrors its original is accepted');
  set constraints all deferred;
  perform test_helpers.expect_error(
    format($f$insert into ledger.transactions (kind, idempotency_key, occurred_at, reverses_id) values ('reversal', 'k-rev-2', now(), %L)$f$, orig),
    '23505', 'ledger: a transaction is reversed at most once');
end $$;

select test_helpers.expect_error(
  $$insert into ledger.fee_schedules (line, version, rate_bps, valid_from) values ('rewards_fee', 2, 60, '2026-06-01')$$,
  '23P01', 'ledger: fee schedule versions cannot overlap in time');

-- merchant fee cap: 2.5% of Chappi sales
select test_helpers.expect_error(
  format($f$insert into ledger.merchant_fee_months (store_id, month, chappi_sales_kobo, fees_charged_kobo) values (%L, '2026-12-01', 100000000, 2500001)$f$, (select store from fx)),
  '23514', 'ledger: merchant fees above 2.5% of Chappi sales are refused');
insert into ledger.merchant_fee_months (store_id, month, chappi_sales_kobo, fees_charged_kobo)
  select store, '2026-11-01', 100000000, 2500000 from fx;
select test_helpers.ok(true, 'ledger: fees at exactly 2.5% are allowed');

-- ------------------------------------------------------ verification
insert into verification.sales (id, store_id, cashier_user_id, channel, total_kobo, created_on_device_at)
  select sale, store, owner, 'in_store', 300000, now() from fx;
insert into verification.sale_lines (sale_id, line_no, product_id, gtin, quantity, unit_price_kobo)
  select sale, 1, product, '6151100045678', 2, 150000 from fx;

select test_helpers.expect_error(
  format($f$insert into verification.sales (id, store_id, cashier_user_id, channel, total_kobo, created_on_device_at) values (%L, %L, %L, 'in_store', 300000, now())$f$,
         (select sale from fx), (select store from fx), (select owner from fx)),
  '23505', 'verification: an offline sale resent with the same id is recorded once');

select test_helpers.expect_error(
  format($f$insert into verification.sale_qr (sale_id, token_hash, expires_at) values (%L, '\x01', now() + interval '20 minutes')$f$, (select sale from fx)),
  '23514', 'verification: a sale QR cannot live longer than 15 minutes');

insert into verification.sale_qr (sale_id, token_hash, expires_at)
  select sale, '\x02', now() + interval '15 minutes' from fx;

do $$
declare n int;
begin
  update verification.sale_qr set claimed_by_user_id = (select shopper from fx), claimed_at = now()
   where sale_id = (select sale from fx) and claimed_at is null;
  get diagnostics n = row_count;
  perform test_helpers.ok(n = 1, 'verification: first QR claim succeeds');
  begin
    update verification.sale_qr set claimed_by_user_id = (select owner from fx), claimed_at = now()
     where sale_id = (select sale from fx);
    raise exception 'FAIL  verification: QR claimed twice';
  exception when restrict_violation then raise notice 'PASS  verification: a claimed QR cannot be claimed again';
  end;
end $$;

select test_helpers.expect_error(
  format($f$update verification.sales set status = 'verified', method = 'sale_qr', customer_user_id = %L, verified_at = now(), total_kobo = 999 where id = %L$f$,
         (select shopper from fx), (select sale from fx)),
  '23514', 'verification: sale total must equal its lines');

select test_helpers.expect_error(
  format($f$update verification.sales set status = 'verified', method = 'phone_code', customer_user_id = %L, verified_at = now() where id = %L$f$,
         (select shopper from fx), (select sale from fx)),
  '23514', 'verification: no sale is verified without a confirmed code');
select test_helpers.expect_error(
  format($f$update verification.sales set status = 'verified', method = 'sale_qr', customer_user_id = %L, verified_at = now() where id = %L$f$,
         (select owner from fx), (select sale from fx)),
  '23514', 'verification: only the shopper who claimed the QR verifies the sale');

update verification.sales set status = 'verified', method = 'sale_qr', customer_user_id = (select shopper from fx), verified_at = now()
 where id = (select sale from fx);
select test_helpers.ok(true, 'verification: sale verified when total matches lines');

select test_helpers.expect_error(
  format($f$insert into verification.sale_lines (sale_id, line_no, product_id, quantity, unit_price_kobo) values (%L, 2, %L, 1, 100)$f$,
         (select sale from fx), (select product from fx)),
  '23001', 'verification: lines are frozen after verification');

select test_helpers.expect_error(
  format($f$update verification.sales set status = 'open' where id = %L$f$, (select sale from fx)),
  '23514', 'verification: a verified sale cannot go back to open');

-- ------------------------------------------------------------- offers
insert into offers.stock_movements (offer_id, delta, reason, occurred_at)
  select o.id, -3, 'sale', now() from offers.offers o join fx on o.store_id = fx.store;
select test_helpers.ok((select stock_qty from offers.offers o join fx on o.store_id = fx.store) = 7,
  'offers: stock changes through movements');
select test_helpers.expect_error(
  format($f$insert into offers.stock_movements (offer_id, delta, reason, occurred_at) select id, -50, 'sale', now() from offers.offers where store_id = %L$f$, (select store from fx)),
  '23514', 'offers: stock can never go below zero');
select test_helpers.expect_error(
  format($f$update offers.stores set points_rate_bps = 600 where id = %L$f$, (select store from fx)),
  '23514', 'offers: merchant points rate stays between 0.5% and 5%');
select test_helpers.expect_error(
  format($f$insert into offers.store_shifts (store_id, opened_by) values (%L, %L)$f$, (select store from fx), (select owner from fx)),
  '23514', 'offers: shifts are for Chappi Stores only');

-- ---------------------------------------------------------- campaigns
select test_helpers.expect_error(
  format($f$insert into campaigns.campaigns (brand_id, name, type, status, starts_at, ends_at, budget_kobo, shopper_points_per_unit, merchant_bonus_kobo_per_unit, created_by)
           values (%L, 'Milk push', 'points_on_purchase', 'live', now(), now() + interval '28 days', 1000000000, 55, 2500, %L)$f$,
         (select brand from fx), (select owner from fx)),
  '23514', 'campaigns: cannot go live without an FCCPC certificate');

select test_helpers.expect_error(
  format($f$insert into campaigns.campaigns (brand_id, name, type, starts_at, ends_at, budget_kobo, shopper_points_per_unit, merchant_bonus_kobo_per_unit, created_by)
           values (%L, 'Thin', 'points_on_purchase', now(), now() + interval '28 days', 1000000000, 20, 1000, %L)$f$,
         (select brand from fx), (select owner from fx)),
  '23514', 'campaigns: rewards below N120 per expected buyer-day are refused');

with c as (
  insert into campaigns.campaigns (brand_id, name, type, starts_at, ends_at, budget_kobo,
                                   shopper_points_per_unit, merchant_bonus_kobo_per_unit, created_by)
  select brand, 'Milk push', 'points_on_purchase', now(), now() + interval '28 days', 1000000000, 55, 2500, owner from fx
  returning id
)
insert into campaigns.buyer_days (campaign_id, customer_user_id, business_date, first_sale_id, units, fee_kobo)
select c.id, fx.shopper, platform.lagos_date(now()), fx.sale, 2, 8000 from c, fx;

select test_helpers.expect_error(
  format($f$insert into campaigns.buyer_days (campaign_id, customer_user_id, business_date, first_sale_id, units, fee_kobo)
           select campaign_id, customer_user_id, business_date, %L, 1, 8000 from campaigns.buyer_days$f$, platform.uuid_v7()),
  '23505', 'campaigns: the N80 buyer fee is charged once per shopper per campaign per day');

-- ------------------------------------------------------------- orders
select test_helpers.expect_error(
  format($f$insert into orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash, accept_by)
           values (%L, %L, 'basket', 'pickup', 300000, '\x03', now() + interval '30 minutes')$f$, (select shopper from fx), (select store from fx)),
  '23514', 'orders: the acceptance window is exactly 10 minutes');
select test_helpers.expect_error(
  format($f$insert into orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash, placed_at, accept_by, payment_status)
           values (%L, %L, 'basket', 'pickup', 300000, '\x03', now(), now() + interval '10 minutes', 'released')$f$, (select shopper from fx), (select store from fx)),
  '23514', 'orders: the payment is released only at handover');
select test_helpers.expect_error(
  format($f$insert into orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash, placed_at, accept_by, client_order_id)
           values (%L, %L, 'basket', 'pickup', 300000, '\x03', now(), now() + interval '10 minutes', 'short')$f$, (select shopper from fx), (select store from fx)),
  '23514', 'orders: the app order ID is 8 to 64 characters');
do $$ begin
  insert into orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash, placed_at, accept_by, client_order_id)
    values ((select shopper from fx), (select store from fx), 'basket', 'pickup', 300000, '\x03', now(), now() + interval '10 minutes', 'order-key-1');
end $$;
select test_helpers.expect_error(
  format($f$insert into orders.orders (customer_user_id, store_id, source, fulfilment, subtotal_kobo, handover_code_hash, placed_at, accept_by, client_order_id)
           values (%L, %L, 'basket', 'pickup', 300000, '\x03', now(), now() + interval '10 minutes', 'order-key-1')$f$, (select shopper from fx), (select store from fx)),
  '23505', 'orders: one order per shopper and app order ID');

select test_helpers.expect_error(
  $$insert into payments.checkouts (purpose, payer_id, partner, amount_kobo, method)
    values ('order', gen_random_uuid(), 'fake', 1000, 'transfer')$$,
  '23514', 'payments: an order checkout names its order and store');
select test_helpers.expect_error(
  $$insert into payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method)
    values (gen_random_uuid(), gen_random_uuid(), 'order', gen_random_uuid(), 'fake', 1000, 'transfer')$$,
  '23514', 'payments: a transfer checkout names the account it is paid into');
select test_helpers.expect_error(
  $$insert into payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method, status, refund_kobo)
    values (gen_random_uuid(), gen_random_uuid(), 'order', gen_random_uuid(), 'chappi_points', 1000, 'points', 'paid', 2000)$$,
  '23514', 'payments: a refund never exceeds what was paid');
do $$ declare o uuid := gen_random_uuid(); begin
  insert into payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method, status)
    values (o, gen_random_uuid(), 'order', gen_random_uuid(), 'chappi_points', 1000, 'points', 'paid');
  perform test_helpers.expect_error(
    format($f$insert into payments.checkouts (order_id, store_id, purpose, payer_id, partner, amount_kobo, method, status)
             values (%L, gen_random_uuid(), 'order', gen_random_uuid(), 'chappi_points', 1000, 'points', 'paid')$f$, o),
    '23505', 'payments: one live checkout per order');
end $$;

select test_helpers.expect_error(
  $$insert into bills.purchases (buyer_user_id, product_type, provider, recipient_enc, amount_kobo, paid_with, aggregator,
           client_reference, status, points_used)
    values (gen_random_uuid(), 'airtime', 'MTN airtime', '\x01', 50000, 'points', 'fake', gen_random_uuid(), 'failed', 500)$$,
  '23514', 'bills: a failed purchase spent no points');
select test_helpers.expect_error(
  $$insert into bills.purchases (sold_by_store_id, product_type, provider, recipient_enc, amount_kobo, paid_with, aggregator,
           client_reference, status, points_used)
    values (gen_random_uuid(), 'airtime', 'MTN airtime', '\x01', 50000, 'store_payout', 'fake', gen_random_uuid(), 'success', 500)$$,
  '23514', 'bills: only a points purchase uses points');

-- ------------------------------------------------------------ support
select test_helpers.expect_error(
  $$insert into support.tickets (subject, from_user_id, status) values ('No points', gen_random_uuid(), 'resolved')$$,
  '23514', 'support: a resolved ticket names who resolved it, when and how');
select test_helpers.expect_error(
  $$insert into support.tickets (subject, from_user_id) values ('No points', gen_random_uuid())$$,
  '23514', 'support: a ticket is about a store or a shopper');
do $$ declare t uuid; begin
  insert into support.tickets (subject, from_user_id, shopper_id) values ('No points', gen_random_uuid(), gen_random_uuid()) returning id into t;
  insert into support.messages (ticket_id, from_side, author_user_id, author_name, text) values (t, 'customer', gen_random_uuid(), 'Aisha', 'Hello');
  perform test_helpers.expect_error(
    format($f$update support.messages set text = 'changed' where ticket_id = %L$f$, t),
    '23001', 'support: messages cannot be edited');
end $$;

-- ------------------------------------------------------------- supply
select test_helpers.expect_error(
  $$insert into supply.restock_orders (store_id, supplier_id, status, total_kobo, routing_fee_kobo, routing_fee_transaction_id)
    select gen_random_uuid(), id, 'declined', 100000, 1000, gen_random_uuid() from supply.suppliers limit 1$$,
  '23514', 'supply: no routing fee on an order that was not delivered');
select test_helpers.expect_error(
  $$insert into supply.category_supply_status (category_id, city_area_id, status, active_stores, supplier_credit_days, gross_margin_bps, credit_partner_live, months_meeting)
    values (gen_random_uuid(), gen_random_uuid(), 'on', 250, 30, 700, true, 3)$$,
  '23514', 'supply: Chappi Retail cannot switch on below 300 active stores');

-- ------------------------------------------------------------ identity
select test_helpers.expect_error(
  $$insert into identity.users (status) values ('active')$$,
  '23514', 'identity: a user needs a phone or a web login');
do $$ begin
  insert into identity.users (id, phone_hash, phone_enc) values ((select shopper from fx), '\x0a', '\x0b');
  insert into identity.consents (user_id, purpose, granted, policy_version, source)
    values ((select shopper from fx), 'privacy', true, '2026-12', 'shopper_app');
  begin
    update identity.consents set granted = false;
    raise exception 'FAIL  identity: consent history edited';
  exception when restrict_violation then raise notice 'PASS  identity: consent history cannot be edited';
  end;
end $$;
select test_helpers.expect_error(
  format($f$insert into identity.memberships (user_id, org_type, org_id, role) values (%L, 'store', %L, 'brand_admin')$f$,
         (select shopper from fx), (select store from fx)),
  '23514', 'identity: roles must match the organisation type');
select test_helpers.expect_error(
  format($f$update identity.users set language = 'English' where id = %L$f$, (select shopper from fx)),
  '23514', 'identity: a language is a language pack code');
select test_helpers.expect_error(
  format($f$insert into identity.memberships (user_id, org_type, org_id, role) values (%L, 'store', %L, 'cashier')$f$,
         (select shopper from fx), (select store from fx)),
  '23514', 'identity: shop staff must have a PIN');
select test_helpers.expect_error(
  format($f$insert into identity.memberships (user_id, org_type, org_id, role, pin_hash) values (%L, 'store', %L, 'owner', '\x01')$f$,
         (select shopper from fx), (select store from fx)),
  '23514', 'identity: a shop owner has no staff PIN');
select test_helpers.expect_error(
  format($f$insert into identity.devices (user_id, platform, app, trusted) values (%L, 'android', 'merchant', true)$f$,
         (select shopper from fx)),
  '23514', 'identity: a trusted device belongs to a store and has a secret');
do $$ begin
  insert into identity.deletion_requests (user_id, kind) values ((select shopper from fx), 'deletion');
  begin
    insert into identity.deletion_requests (user_id, kind) values ((select shopper from fx), 'deletion');
    raise exception 'FAIL  identity: two open deletion requests';
  exception when unique_violation then raise notice 'PASS  identity: one open data request of each kind';
  end;
end $$;
select test_helpers.expect_error(
  format($f$insert into identity.devices (user_id, platform, app, push_token_enc) values (%L, 'android', 'shopper', '\x01')$f$,
         (select shopper from fx)),
  '23514', 'identity: a push token is stored with its hash');

-- ------------------------------------------------------------ catalogue review
select test_helpers.expect_error(
  format($f$insert into catalogue.product_submissions (submitted_by, gtin, proposed_name, status, reviewed_at, reason)
            values (%L, '96385074', 'Malt', 'rejected', now(), ' ')$f$, (select shopper from fx)),
  '23514', 'catalogue: a rejected submission says why');

do $$
declare b uuid; p uuid;
begin
  insert into catalogue.brands (name) values ('Claim check brand') returning id into b;
  insert into catalogue.products (gtin, brand_id, category_id, name, status, source)
    select '96385074', b, id, 'Claim check product', 'active', 'ops'
      from catalogue.categories where slug = 'uncategorised' returning id into p;
  begin
    insert into catalogue.brand_claims (brand_id, product_id, status, valid_from, valid_until)
      values (b, p, 'approved', current_date, current_date + 365);
    raise exception 'FAIL  catalogue: an approved claim without its fee';
  exception when check_violation then raise notice 'PASS  catalogue: an approved brand claim cites the fee it paid';
  end;
end $$;

do $$ begin
  insert into catalogue.search_queue (product_id, event_id) values (null, '00000000-0000-7000-8000-0000000000c1');
  begin
    insert into catalogue.search_queue (product_id, event_id) values (null, '00000000-0000-7000-8000-0000000000c1');
    raise exception 'FAIL  catalogue: one event queued twice for search';
  exception when unique_violation then raise notice 'PASS  catalogue: an event is queued for search once';
  end;
end $$;

select test_helpers.expect_error(
  $$update offers.stores set status = 'active' where name = 'Mama Tee Provisions'$$,
  '23514', 'offers: a trading store has a city and an area');

select test_helpers.expect_error(
  $$insert into offers.sync_batches (store_id, client_batch_id, changes)
    select id, '00000000-0000-7000-8000-0000000000d1', 0 from offers.stores limit 1$$,
  '23514', 'offers: a sync batch keeps its answer');

insert into risk.cases (subject_type, subject_id) values ('store', '00000000-0000-7000-8000-0000000000e1');
insert into risk.case_actions (case_id, action, note, requested_by)
  select id, 'release_hold', 'release it', '00000000-0000-7000-8000-0000000000e2' from risk.cases
   where subject_id = '00000000-0000-7000-8000-0000000000e1';
select test_helpers.expect_error(
  $$update risk.case_actions set outcome = 'done', decided_by = requested_by, decided_at = now()
     where action = 'release_hold' and requested_by = '00000000-0000-7000-8000-0000000000e2'$$,
  '23514', 'risk: a second person approves a case action');
select test_helpers.expect_error(
  $$insert into risk.case_actions (case_id, action, note, requested_by)
    select id, 'suspend', 'and suspend', '00000000-0000-7000-8000-0000000000e2' from risk.cases
     where subject_id = '00000000-0000-7000-8000-0000000000e1'$$,
  '23505', 'risk: one action waits at a time');
insert into risk.sale_units (sale_id, line_no, store_id, shopper_id, product_id, units, campaign_eligible, sold_at, outcome)
  values ('00000000-0000-7000-8000-0000000000e3', 1, '00000000-0000-7000-8000-0000000000e1',
          '00000000-0000-7000-8000-0000000000e2', '00000000-0000-7000-8000-0000000000e4', 2, true, now(), 'clean');
select test_helpers.expect_error(
  $$update risk.sale_units set outcome = 'flagged' where sale_id = '00000000-0000-7000-8000-0000000000e3'$$,
  '23001', 'risk: the sale history is append-only');

insert into ledger.sale_rewards (sale_id, status, reversed_at, reversal_reason)
  values ('00000000-0000-7000-8000-0000000000f1', 'reversed', now(), 'reversed before posting');
select test_helpers.expect_error(
  $$update ledger.sale_rewards set status = 'posted', reversed_at = null, reversal_reason = null, posted_at = now()
     where sale_id = '00000000-0000-7000-8000-0000000000f1'$$,
  '23001', 'ledger: a reversed sale is never posted again');
select test_helpers.expect_error(
  $$insert into ledger.sale_rewards (sale_id, store_id, shopper_id, sale_kobo, rate_bps, points, sold_at, status, posted_at)
    values ('00000000-0000-7000-8000-0000000000f2', '00000000-0000-7000-8000-0000000000f3',
            '00000000-0000-7000-8000-0000000000f4', 100000, 100, 10, now(), 'posted', now())$$,
  '23514', 'ledger: posted points cite their transaction');

select test_helpers.expect_error(
  $$insert into ledger.point_lots (account_id, shopper_user_id, funder_type, funder_id, points_initial, points_remaining, earned_at, expires_at, source_transaction_id)
    select a.id, '00000000-0000-7000-8000-0000000000a9', 'chappi_engagement', '00000000-0000-7000-8000-0000000000aa', 1, 1, now(), now() + interval '1 year',
           (select id from ledger.transactions limit 1)
      from ledger.accounts a limit 1$$,
  '23514', 'ledger: engagement-funded points name no outside funder');
select test_helpers.expect_error(
  $$insert into ledger.check_ins (shopper_id, lagos_day, streak, points, transaction_id)
    values ('00000000-0000-7000-8000-0000000000a9', current_date, 0, 1, '00000000-0000-7000-8000-0000000000ab')$$,
  '23514', 'ledger: a check-in starts its streak at 1');

-- ------------------------------------------------------------- grants
do $$ begin
  set local role svc_catalogue;
  begin
    perform 1 from ledger.entries limit 1;
    raise exception 'FAIL  grants: catalogue read the ledger';
  exception when insufficient_privilege then raise notice 'PASS  grants: a service cannot read another service''s schema';
  end;
  reset role;
  set local role svc_ledger;
  begin
    update ledger.entries set amount_kobo = 1;
    raise exception 'FAIL  grants: ledger role could update entries';
  exception when insufficient_privilege then raise notice 'PASS  grants: the ledger role itself cannot update entries';
  end;
  reset role;
  set local role chappi_readonly;
  begin
    perform 1 from identity.users limit 1;
    raise exception 'FAIL  grants: readonly saw identity';
  exception when insufficient_privilege then raise notice 'PASS  grants: analysts cannot read identity data';
  end;
  reset role;
end $$;

-- ----------------------------------------------------------- payments
select test_helpers.expect_error(
  format($f$insert into payments.shop_accounts (store_id, partner, partner_ref, account_number, bank_name) values (%L, 'monnify', 'x1', '0123456789', 'Moniepoint')$f$, (select store from fx)),
  '23514', 'payments: shop accounts are held only at the SeaBaas bank partners');
insert into payments.shop_accounts (store_id, partner, partner_ref, account_number, bank_name)
  select store, 'sterling', 'st-1', '0123456789', 'Sterling Bank' from fx;
select test_helpers.ok(true, 'payments: a Sterling Bank shop account is accepted');

-- --------------------------------------------- ledger hardening (0014)
do $$ begin
  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('adjustment', 'k-empty', now());
    set constraints all immediate;
    raise exception 'FAIL  ledger: empty transaction accepted';
  exception when check_violation then raise notice 'PASS  ledger: a transaction with no entries is refused';
  end;
end $$;
set constraints all deferred;

do $$
declare orig uuid; r uuid; a1 uuid; a2 uuid;
begin
  select id into a1 from ledger.accounts where purpose = 'cap_rebate';
  select id into a2 from ledger.accounts where purpose = 'clearing';
  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('adjustment', 'k-orig-2', now()) returning id into orig;
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (orig, a1, 500), (orig, a2, -500);
  set constraints all immediate;
  set constraints all deferred;
  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at, reverses_id) values ('reversal', 'k-bad-rev', now(), orig) returning id into r;
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values (r, a1, -300), (r, a2, 300);
    set constraints all immediate;
    raise exception 'FAIL  ledger: partial reversal accepted';
  exception when check_violation then raise notice 'PASS  ledger: a reversal that does not exactly undo its original is refused';
  end;
end $$;
set constraints all deferred;

-- Points: issue 50 brand-funded points, spend, overspend, mismatch, expire.
do $$
declare
  shopper uuid := (select shopper from fx); brand uuid := (select brand from fx); store uuid := (select store from fx);
  wallet uuid; pts uuid; merch uuid; t uuid; t2 uuid; spent bigint;
begin
  insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values ('brand', brand, 'brand_wallet', 'credit') returning id into wallet;
  insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values ('shopper', shopper, 'points_brand_funded', 'credit') returning id into pts;
  select id into merch from ledger.accounts where owner_type = 'merchant' and owner_id = store and purpose = 'merchant_payable';

  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('campaign_reward', 'k-issue-50', now()) returning id into t;
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t, wallet, 5000), (t, pts, -5000);
  insert into ledger.point_lots (shopper_user_id, account_id, funder_type, funder_id, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
    values (shopper, pts, 'brand', brand, t, 50, 50, now(), now() + interval '12 months');
  set constraints all immediate;
  perform test_helpers.ok(true, 'points: a lot matching its ledger credit is accepted');
  set constraints all deferred;

  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('campaign_reward', 'k-issue-bad', now()) returning id into t2;
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t2, wallet, 5000), (t2, pts, -5000);
    insert into ledger.point_lots (shopper_user_id, account_id, funder_type, funder_id, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
      values (shopper, pts, 'brand', brand, t2, 60, 60, now(), now() + interval '12 months');
    set constraints all immediate;
    raise exception 'FAIL  points: lot larger than its credit accepted';
  exception when check_violation then raise notice 'PASS  points: a lot that does not match its ledger credit is refused';
  end;
  set constraints all deferred;

  begin
    update ledger.point_lots set points_remaining = 0 where source_transaction_id = t;
    raise exception 'FAIL  points: lot balance edited directly';
  exception when restrict_violation then raise notice 'PASS  points: a lot balance cannot be edited directly';
  end;

  -- spend 30
  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('redemption', 'k-spend-30', now()) returning id into t2;
  select sum(points) into spent from ledger.spend_points(shopper, 30, t2);
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t2, pts, 3000), (t2, merch, -3000);
  set constraints all immediate;
  perform test_helpers.ok(spent = 30 and (select points_remaining from ledger.point_lots where source_transaction_id = t) = 20,
    'points: spending 30 of 50 leaves 20, matched to the ledger');
  set constraints all deferred;

  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('redemption', 'k-spend-25', now()) returning id into t2;
    perform ledger.spend_points(shopper, 25, t2);
    raise exception 'FAIL  points: overspend accepted';
  exception when check_violation then raise notice 'PASS  points: spending more than the balance is refused';
  end;

  begin
    insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('redemption', 'k-spend-mis', now()) returning id into t2;
    perform ledger.spend_points(shopper, 10, t2);
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t2, pts, 500), (t2, merch, -500);
    set constraints all immediate;
    raise exception 'FAIL  points: consumption mismatch accepted';
  exception when check_violation then raise notice 'PASS  points: points spent must match the ledger debit';
  end;
  set constraints all deferred;

  -- an already-expired lot of 15 points goes back to the brand wallet
  insert into ledger.transactions (kind, idempotency_key, occurred_at) values ('campaign_reward', 'k-issue-old', now() - interval '13 months') returning id into t2;
  insert into ledger.entries (transaction_id, account_id, amount_kobo) values (t2, wallet, 1500), (t2, pts, -1500);
  insert into ledger.point_lots (shopper_user_id, account_id, funder_type, funder_id, source_transaction_id, points_initial, points_remaining, earned_at, expires_at)
    values (shopper, pts, 'brand', brand, t2, 15, 15, now() - interval '13 months', now() - interval '1 month');
  set constraints all immediate;
  set constraints all deferred;
  perform test_helpers.ok(ledger.expire_points() = 1, 'points: the expiry run finds the expired lot');
  set constraints all immediate;
  perform test_helpers.ok(
    (select balance_kobo from ledger.balances where account_id = wallet) = 5000
    and (select points_remaining from ledger.point_lots where source_transaction_id = t2) = 0,
    'points: expired brand points return to the brand wallet');
  perform test_helpers.ok(ledger.expire_points() = 0, 'points: the expiry run is safe to repeat');
  set constraints all deferred;
end $$;

-- Settlement matching
do $$
declare f uuid; n int;
begin
  insert into payments.collections (store_id, partner, partner_ref, amount_kobo, received_at) values
    ((select store from fx), 'sterling', 'A', 100000, now()),
    ((select store from fx), 'sterling', 'C', 50000, now()),
    ((select store from fx), 'sterling', 'D', 70000, now());
  insert into payments.settlement_files (partner, business_date, file_url)
    values ('sterling', platform.lagos_date(now()), 's3://x') returning id into f;
  insert into payments.settlement_lines (file_id, partner_ref, kind, amount_kobo) values
    (f, 'A', 'collection', 100000),   -- matches
    (f, 'B', 'collection', 20000),    -- not in Chappi's records
    (f, 'D', 'collection', 75000);    -- wrong amount; C is missing from the file
  n := payments.match_settlement(f);
  perform test_helpers.ok(n = 3, 'payments: settlement matching finds all three planted breaks');
  perform test_helpers.ok(payments.match_settlement(f) = 0, 'payments: settlement matching is safe to repeat');
end $$;

-- ---------------------------------------------------------------- ids
select test_helpers.ok(
  (select bool_and(substr(u::text, 15, 1) = '7' and substr(u::text, 20, 1) in ('8', '9', 'a', 'b'))
     from (select platform.uuid_v7() u from generate_series(1, 1000)) x),
  'ids: uuid_v7 carries version 7 and the RFC variant');
select test_helpers.ok(
  (select bool_and(a < b) from (select platform.uuid_v7() a, (pg_sleep(0.002) is not null) s) x1,
                                lateral (select platform.uuid_v7() b) x2),
  'ids: uuid_v7 sorts by creation time');

-- -------------------------------------------------------------- outbox
insert into platform.event_subscribers (source_schema, subscriber)
  values ('identity', 'invariant-test');
insert into platform.event_deliveries (source_schema, event_id, subscriber)
  values ('identity', '00000000-0000-7000-8000-000000000001', 'invariant-test');
select test_helpers.expect_error(
  $$insert into platform.event_deliveries (source_schema, event_id, subscriber) values ('identity', '00000000-0000-7000-8000-000000000001', 'invariant-test')$$,
  '23505', 'delivery: source, event and subscriber are unique');
select test_helpers.expect_error(
  $$insert into platform.event_deliveries (source_schema, event_id, subscriber, status) values ('identity', '00000000-0000-7000-8000-000000000002', 'invariant-test', 'invalid')$$,
  '23514', 'delivery: invalid status is refused');
select test_helpers.expect_error(
  $$insert into platform.event_deliveries (source_schema, event_id, subscriber, attempts) values ('identity', '00000000-0000-7000-8000-000000000002', 'invariant-test', -1)$$,
  '23514', 'delivery: negative attempts are refused');
select test_helpers.expect_error(
  $$insert into platform.dead_letters (source_schema, event_id, subscriber, last_error) values ('identity', '00000000-0000-7000-8000-000000000002', 'invariant-test', 'error')$$,
  '23503', 'delivery: dead letter requires a delivery');
insert into platform.event_trace_context (source_schema, event_id, traceparent)
  values ('identity', '00000000-0000-7000-8000-000000000001', 'trace');
select test_helpers.expect_error(
  $$insert into platform.event_trace_context (source_schema, event_id, traceparent) values ('identity', '00000000-0000-7000-8000-000000000001', 'trace')$$,
  '23505', 'trace context: source and event are unique');
select test_helpers.expect_error(
  $$insert into platform.event_trace_context (source_schema, event_id, traceparent) values ('identity', '00000000-0000-7000-8000-000000000002', '')$$,
  '23514', 'trace context: empty traceparent is refused');
select test_helpers.expect_error(
  $$insert into platform.event_trace_context (source_schema, event_id, traceparent) values ('', '00000000-0000-7000-8000-000000000002', 'trace')$$,
  '23514', 'trace context: empty schema is refused');
-- 0034 pilot campaigns
insert into campaigns.campaigns (id, brand_id, name, type, starts_at, ends_at, budget_kobo, shopper_points_per_unit, merchant_bonus_kobo_per_unit, created_by)
  values ('00000000-0000-7000-8000-0000000c0034', platform.uuid_v7(), 'Invariant 0034', 'points_on_purchase', now(), now() + interval '7 days', 100000, 1, 8000, platform.uuid_v7());
select test_helpers.expect_error(
  $$update campaigns.campaigns set spent_kobo = 100001 where id = '00000000-0000-7000-8000-0000000c0034'$$,
  '23514', 'campaigns: spend never passes the budget');
select test_helpers.expect_error(
  $$update campaigns.campaigns set status = 'exhausted', refunded_kobo = 5 where id = '00000000-0000-7000-8000-0000000c0034'$$,
  '23514', 'campaigns: what is released is the unspent budget');
select test_helpers.expect_error(
  $$update campaigns.campaigns set cities = array['lagos'] where id = '00000000-0000-7000-8000-0000000c0034'$$,
  '23514', 'campaigns: only Chappi cities');
insert into campaigns.holdouts (campaign_id, store_id) values ('00000000-0000-7000-8000-0000000c0034', '00000000-0000-7000-8000-0000000c5034');
select test_helpers.expect_error(
  $$insert into campaigns.campaign_stores (campaign_id, store_id, opted_in_at) values ('00000000-0000-7000-8000-0000000c0034', '00000000-0000-7000-8000-0000000c5034', now())$$,
  '23514', 'campaigns: a held-out store cannot join');
select test_helpers.expect_error(
  $$insert into campaigns.brand_wallets (brand_id, partner, bank_name, account_number, account_name) values (platform.uuid_v7(), 'fake', 'Bank', '12345', 'X')$$,
  '23514', 'campaigns: a wallet account number has ten digits');

-- 0035 payouts
insert into payments.payout_runs (id, partner, business_date) values ('00000000-0000-7000-8000-0000000c0035', 'invariant', '2020-01-01');
insert into payments.payout_run_approvals (run_id, approved_by) values ('00000000-0000-7000-8000-0000000c0035', platform.uuid_v7());
select test_helpers.expect_error(
  $$delete from payments.payout_run_approvals where run_id = '00000000-0000-7000-8000-0000000c0035'$$,
  '23001', 'payouts: an approval is never taken back');
select test_helpers.expect_error(
  $$update payments.payout_runs set held_kobo = -1 where id = '00000000-0000-7000-8000-0000000c0035'$$,
  '23514', 'payouts: held money is never negative');

-- 0036 restock routing
insert into supply.suppliers (id, name, kind, cities) values ('00000000-0000-7000-8000-0000000c0036', 'Invariant Distributors', 'distributor', array['abuja']);
insert into supply.restock_orders (id, store_id, supplier_id, total_kobo) values ('00000000-0000-7000-8000-0000000c1036', platform.uuid_v7(), '00000000-0000-7000-8000-0000000c0036', 10000);
select test_helpers.expect_error(
  $$update supply.restock_orders set routing_fee_kobo = 100, routing_fee_transaction_id = platform.uuid_v7() where id = '00000000-0000-7000-8000-0000000c1036'$$,
  '23514', 'restock: no routing fee before delivery');
select test_helpers.expect_error(
  $$update supply.restock_orders set status = 'delivered', delivered_confirmed_at = now(), delivered_kobo = 20000 where id = '00000000-0000-7000-8000-0000000c1036'$$,
  '23514', 'restock: delivered value never passes the order');
select test_helpers.expect_error(
  $$update supply.restock_orders set status = 'declined' where id = '00000000-0000-7000-8000-0000000c1036'$$,
  '23514', 'restock: a decline says why');
select test_helpers.expect_error(
  $$update supply.suppliers set cities = array['lagos'] where id = '00000000-0000-7000-8000-0000000c0036'$$,
  '23514', 'restock: distributors serve Chappi cities');

-- 0037 credit rail
insert into credit.applications (id, store_id, partner, requested_kobo, approved_kobo, status, type)
  values ('00000000-0000-7000-8000-0000000c0037', '00000000-0000-7000-8000-0000000c5037', 'invariant', 100, 100, 'approved', 'stock');
select test_helpers.expect_error(
  $$insert into credit.applications (store_id, partner, requested_kobo, approved_kobo, status, type)
    values ('00000000-0000-7000-8000-0000000c5037', 'invariant', 100, 100, 'approved', 'stock')$$,
  '23505', 'credit: one live stock credit line per store');
select test_helpers.expect_error(
  $$insert into credit.applications (store_id, partner, requested_kobo, status, type) values (platform.uuid_v7(), 'invariant', 100, 'declined', 'stock')$$,
  '23514', 'credit: a decline says why');
select test_helpers.expect_error(
  $$insert into credit.applications (store_id, partner, requested_kobo, approved_kobo, status, type) values (platform.uuid_v7(), 'invariant', 100, 100, 'approved', 'growth')$$,
  '23514', 'credit: approved growth credit has a term and a supplier');

-- 0038 field operations
insert into field.checklist (city, item_id, done_by, note) values ('kano', 'kit_printed', platform.uuid_v7(), 'Invariant print run');
select test_helpers.expect_error(
  $$delete from field.checklist where city = 'kano' and item_id = 'kit_printed'$$,
  '23001', 'field: a done checklist item stays done');
select test_helpers.expect_error(
  $$insert into field.people (user_id, name, kind, city) values (platform.uuid_v7(), 'Agent', 'agent', 'abuja')$$,
  '23514', 'field: an agent has a supervisor and a hub');
select test_helpers.expect_error(
  $$insert into field.hubs (name, city, qr_stands) values ('Invariant hub', 'abuja', -1)$$,
  '23514', 'field: hub stock is never negative');

-- 0039 ops console
insert into ops.merchant_notes (id, store_id, author_id, author_name, text) values ('00000000-0000-7000-8000-0000000c0039', platform.uuid_v7(), platform.uuid_v7(), 'Ops', 'Called the owner');
select test_helpers.expect_error(
  $$update ops.merchant_notes set text = 'Changed' where id = '00000000-0000-7000-8000-0000000c0039'$$,
  '23001', 'ops: a merchant note stays as written');

select test_helpers.ok(
  (select count(*) from information_schema.tables where table_name = 'outbox') = 15,
  'every publishing schema has an outbox');
select test_helpers.ok(
  (select count(*) from ledger.fee_schedules) = 12 and
  (select count(*) from ledger.accounts where purpose = 'revenue') = 13,
  'seed: fee schedules and one revenue account per line');

rollback;
