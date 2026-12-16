-- 0029 Daily check-in and the shopper's shopping list.
-- Check-in points are funded by the Chappi engagement budget (DECISIONS.md, daily check-in):
-- their own funder type, points account and budget account, so they are never unfunded and
-- expire back to the budget. One check-in per shopper per Lagos day. One active shopping list
-- per shopper.

alter table ledger.accounts drop constraint accounts_purpose_check;
alter table ledger.accounts add constraint accounts_purpose_check check (purpose in (
  'points_merchant_funded', 'points_brand_funded', 'points_launch_funded', 'points_engagement_funded',
  'merchant_payable', 'merchant_bonus_held', 'brand_wallet', 'supplier_payable',
  'cash_at_partner', 'partner_float', 'clearing',
  'revenue', 'cap_rebate', 'launch_budget', 'engagement_budget'));

alter table ledger.transactions drop constraint transactions_kind_check;
alter table ledger.transactions add constraint transactions_kind_check check (kind in (
  'sale_rewards', 'campaign_reward', 'verified_buyer_fee', 'fee', 'collection',
  'payout', 'redemption', 'bill_purchase', 'routing_fee', 'wallet_funding',
  'wallet_refund', 'bonus_release', 'clawback', 'credit_repayment', 'credit_referral',
  'points_expiry', 'migration', 'reversal', 'adjustment', 'check_in'));

alter table ledger.point_lots drop constraint point_lots_funder_type_check;
alter table ledger.point_lots add constraint point_lots_funder_type_check
  check (funder_type in ('merchant', 'brand', 'chappi_launch', 'chappi_engagement'));
alter table ledger.point_lots drop constraint point_lots_check2;
alter table ledger.point_lots add constraint point_lots_chappi_funder_check
  check ((funder_type in ('chappi_launch', 'chappi_engagement')) = (funder_id is null));

insert into ledger.accounts (owner_type, owner_id, purpose, normal_side)
  values ('chappi', null, 'engagement_budget', 'debit')
on conflict do nothing;

-- Expired points go back to whoever funded them, the engagement budget included.
create or replace function ledger.expire_points(p_as_of timestamptz default now())
returns int
language plpgsql as $$
declare
  r       record;
  funder  uuid;
  tx      uuid;
  n       int := 0;
begin
  for r in
    select l.* from ledger.point_lots l
     where l.points_remaining > 0 and l.expires_at <= p_as_of
     order by l.expires_at
       for update skip locked
  loop
    select a.id into funder from ledger.accounts a
     where (r.funder_type = 'brand'             and a.owner_type = 'brand'    and a.owner_id = r.funder_id and a.purpose = 'brand_wallet')
        or (r.funder_type = 'merchant'          and a.owner_type = 'merchant' and a.owner_id = r.funder_id and a.purpose = 'merchant_payable')
        or (r.funder_type = 'chappi_launch'     and a.owner_type = 'chappi'   and a.purpose = 'launch_budget')
        or (r.funder_type = 'chappi_engagement' and a.owner_type = 'chappi'   and a.purpose = 'engagement_budget');
    if funder is null then
      raise exception 'no % account to return expired lot % to', r.funder_type, r.id using errcode = 'foreign_key_violation';
    end if;
    insert into ledger.transactions (kind, idempotency_key, source_type, source_id, occurred_at, memo)
         values ('points_expiry', 'points_expiry:' || r.id, 'point_lot', r.id, p_as_of,
                 r.points_remaining || ' points returned to ' || r.funder_type)
      returning id into tx;
    insert into ledger.point_lot_consumptions (lot_id, transaction_id, points) values (r.id, tx, r.points_remaining);
    insert into ledger.entries (transaction_id, account_id, amount_kobo) values
      (tx, r.account_id,  r.points_remaining * 100),
      (tx, funder,       -r.points_remaining * 100);
    n := n + 1;
  end loop;
  return n;
end $$;

create table ledger.check_ins (
  shopper_id     uuid not null,                     -- identity.users(id)
  lagos_day      date not null,
  streak         int  not null check (streak >= 1), -- check-ins in a row, this one included
  points         int  not null check (points > 0),
  transaction_id uuid not null unique references ledger.transactions (id),
  checked_in_at  timestamptz not null default now(),
  primary key (shopper_id, lagos_day)
);
create trigger check_ins_append_only before update or delete on ledger.check_ins
  for each row execute function platform.forbid_change();

create unique index shopping_lists_one_active on orders.shopping_lists (customer_user_id) where archived_at is null;
