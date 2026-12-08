-- 0028 Ledger: one row per sale for its rewards postings, so the points and the rewards fee post
-- once however often the sale is replayed, and a reversal undoes them once. A sale reversed
-- before its rewards were posted keeps a reversed row, so they are never posted later.

create table ledger.sale_rewards (
  sale_id                uuid primary key,          -- verification.sales(id)
  store_id               uuid,                      -- offers.stores(id)
  shopper_id             uuid,                      -- identity.users(id)
  sale_kobo              bigint check (sale_kobo > 0),
  rate_bps               int check (rate_bps between 50 and 500),
  points                 bigint check (points >= 0),
  sold_at                timestamptz,
  points_transaction_id  uuid references ledger.transactions (id),
  fee_transaction_id     uuid references ledger.transactions (id),
  status                 text not null check (status in ('posted', 'reversed')),
  posted_at              timestamptz,
  reversed_at            timestamptz,
  reversal_reason        text,
  -- A posted row carries what was posted; points and their transaction come together.
  check (posted_at is null or (store_id is not null and shopper_id is not null and sale_kobo is not null
                               and rate_bps is not null and points is not null and sold_at is not null)),
  check ((points_transaction_id is not null) = (coalesce(points, 0) > 0)),
  check (fee_transaction_id is null or points_transaction_id is not null),
  check ((status = 'reversed') = (reversed_at is not null and reversal_reason is not null)),
  check (status = 'reversed' or posted_at is not null)
);

-- Posted, then reversed once; never the other way back.
create or replace function ledger.guard_sale_rewards() returns trigger
language plpgsql as $$
begin
  if old.status = 'reversed' or new.status <> 'reversed'
     or (new.sale_id, new.store_id, new.shopper_id, new.sale_kobo, new.rate_bps, new.points, new.sold_at,
         new.points_transaction_id, new.fee_transaction_id, new.posted_at)
        is distinct from
        (old.sale_id, old.store_id, old.shopper_id, old.sale_kobo, old.rate_bps, old.points, old.sold_at,
         old.points_transaction_id, old.fee_transaction_id, old.posted_at) then
    raise exception 'sale rewards % can only go from posted to reversed', old.sale_id using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger sale_rewards_guard before update on ledger.sale_rewards
  for each row execute function ledger.guard_sale_rewards();
create trigger sale_rewards_no_delete before delete on ledger.sale_rewards
  for each row execute function platform.forbid_change();
