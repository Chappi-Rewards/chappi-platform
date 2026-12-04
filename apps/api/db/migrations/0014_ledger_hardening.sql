-- 0014 Ledger hardening
-- Closes the gaps found in review of 0006:
--   1. A transaction with no entries was never checked.
--   2. A reversal was linked to its original but not proved to undo it.
--   3. Point lots could be overspent by two requests at once, and a
--      consumption did not have to match the lot or the ledger entries.
--   4. Nothing expired points or returned them to whoever funded them.
--   5. Settlement files were stored but never matched.
--
-- Points are whole numbers. 1 point = N1 = 100 kobo. Points from the old app
-- convert at 10 to 1, rounded up per shopper (T10A), so no shopper loses value
-- and no fractional point ever enters the ledger.

-- ------------------------------------------------ 1. no empty transactions
create or replace function ledger.check_transaction_has_entries() returns trigger
language plpgsql as $$
declare total bigint; n int;
begin
  select coalesce(sum(amount_kobo), 0), count(*) into total, n
    from ledger.entries where transaction_id = new.id;
  if n < 2 or total <> 0 then
    raise exception 'ledger transaction % must have at least two entries that sum to zero (found %, sum %)',
      new.id, n, total using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger transactions_not_empty after insert on ledger.transactions
  deferrable initially deferred
  for each row execute function ledger.check_transaction_has_entries();

-- ------------------------------------- 2. a reversal mirrors its original
create or replace function ledger.check_reversal_mirrors() returns trigger
language plpgsql as $$
declare mismatched int;
begin
  if new.reverses_id is null then return null; end if;
  select count(*) into mismatched from (
    select account_id, sum(amount_kobo) as net
      from ledger.entries
     where transaction_id in (new.id, new.reverses_id)
     group by account_id
  ) x where net <> 0;
  if mismatched > 0 then
    raise exception 'reversal % does not exactly undo transaction % (% accounts left changed)',
      new.id, new.reverses_id, mismatched using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger transactions_reversal_mirrors after insert on ledger.transactions
  deferrable initially deferred
  for each row execute function ledger.check_reversal_mirrors();

-- --------------------------------------- 3a. lots match their issuance
-- The points in new lots must equal the credit to that points account in the source transaction.
create or replace function ledger.check_lot_issuance() returns trigger
language plpgsql as $$
declare lots_kobo bigint; credited bigint;
begin
  select coalesce(sum(points_initial), 0) * 100 into lots_kobo
    from ledger.point_lots
   where source_transaction_id = new.source_transaction_id and account_id = new.account_id;
  select coalesce(-sum(amount_kobo), 0) into credited
    from ledger.entries
   where transaction_id = new.source_transaction_id and account_id = new.account_id;
  if lots_kobo <> credited then
    raise exception 'point lots in transaction % hold % kobo but the points account was credited %',
      new.source_transaction_id, lots_kobo, credited using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger point_lots_match_issuance after insert on ledger.point_lots
  deferrable initially deferred
  for each row execute function ledger.check_lot_issuance();

-- Lots are immutable except points_remaining, which only a consumption may change.
create or replace function ledger.guard_point_lot() returns trigger
language plpgsql as $$
begin
  if (new.id, new.shopper_user_id, new.account_id, new.funder_type, new.funder_id,
      new.source_transaction_id, new.points_initial, new.earned_at, new.expires_at)
     is distinct from
     (old.id, old.shopper_user_id, old.account_id, old.funder_type, old.funder_id,
      old.source_transaction_id, old.points_initial, old.earned_at, old.expires_at) then
    raise exception 'point lot % cannot be altered', old.id using errcode = 'restrict_violation';
  end if;
  if new.points_remaining <> old.points_remaining
     and coalesce(current_setting('chappi.lot_apply', true), '') <> 'on' then
    raise exception 'points_remaining changes only through ledger.point_lot_consumptions'
      using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger point_lots_guard before update on ledger.point_lots
  for each row execute function ledger.guard_point_lot();
create trigger point_lots_no_delete before delete on ledger.point_lots
  for each row execute function platform.forbid_change();

-- --------------------------------- 3b. consumption is the only way to spend
-- Each consumption decrements its lot. The lot's check (points_remaining >= 0)
-- refuses an overspend, and the row lock serialises concurrent spends.
create or replace function ledger.apply_lot_consumption() returns trigger
language plpgsql as $$
begin
  perform set_config('chappi.lot_apply', 'on', true);
  update ledger.point_lots set points_remaining = points_remaining - new.points where id = new.lot_id;
  perform set_config('chappi.lot_apply', 'off', true);
  return new;
end $$;
create trigger point_lot_consumptions_apply after insert on ledger.point_lot_consumptions
  for each row execute function ledger.apply_lot_consumption();

-- At commit, points consumed in a transaction equal the debits to those points accounts.
create or replace function ledger.check_consumption_matches() returns trigger
language plpgsql as $$
declare bad int;
begin
  select count(*) into bad from (
    select l.account_id, sum(c.points) * 100 as consumed_kobo
      from ledger.point_lot_consumptions c join ledger.point_lots l on l.id = c.lot_id
     where c.transaction_id = new.transaction_id
     group by l.account_id
  ) c
  left join lateral (
    select coalesce(sum(e.amount_kobo), 0) as debited
      from ledger.entries e
     where e.transaction_id = new.transaction_id and e.account_id = c.account_id
  ) e on true
  where c.consumed_kobo <> e.debited;
  if bad > 0 then
    raise exception 'points consumed in transaction % do not match the ledger entries on % account(s)',
      new.transaction_id, bad using errcode = 'check_violation';
  end if;
  return null;
end $$;
create constraint trigger point_lot_consumptions_match after insert on ledger.point_lot_consumptions
  deferrable initially deferred
  for each row execute function ledger.check_consumption_matches();

-- Spend a shopper's points, soonest-expiring first. Locks the lots it takes.
-- Returns one row per lot used, so the caller can post one debit per funder.
create or replace function ledger.spend_points(p_shopper uuid, p_points bigint, p_transaction uuid)
returns table (lot_id uuid, account_id uuid, funder_type text, funder_id uuid, points bigint)
language plpgsql as $$
#variable_conflict use_column
declare
  r    record;
  need bigint := p_points;
  take bigint;
begin
  if p_points is null or p_points <= 0 then
    raise exception 'points to spend must be positive' using errcode = 'check_violation';
  end if;
  for r in
    select l.id, l.account_id, l.funder_type, l.funder_id, l.points_remaining
      from ledger.point_lots l
     where l.shopper_user_id = p_shopper and l.points_remaining > 0 and l.expires_at > now()
     order by l.expires_at, l.earned_at, l.id
       for update
  loop
    exit when need = 0;
    take := least(need, r.points_remaining);
    insert into ledger.point_lot_consumptions (lot_id, transaction_id, points) values (r.id, p_transaction, take);
    lot_id := r.id; account_id := r.account_id; funder_type := r.funder_type; funder_id := r.funder_id; points := take;
    return next;
    need := need - take;
  end loop;
  if need > 0 then
    raise exception 'insufficient points: shopper % is short by %', p_shopper, need using errcode = 'check_violation';
  end if;
end $$;
comment on function ledger.spend_points(uuid, bigint, uuid) is
  'Call after inserting the transaction and before its entries. Post a debit of points*100 kobo to each returned account.';

-- --------------------------------------------- 4. expiry returns points
-- Expired points go back to whoever funded them: brand points to the brand
-- wallet (campaign credit), merchant points to the merchant, launch points to
-- the launch budget. Chappi keeps no expired points as revenue.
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
     where (r.funder_type = 'brand'         and a.owner_type = 'brand'    and a.owner_id = r.funder_id and a.purpose = 'brand_wallet')
        or (r.funder_type = 'merchant'      and a.owner_type = 'merchant' and a.owner_id = r.funder_id and a.purpose = 'merchant_payable')
        or (r.funder_type = 'chappi_launch' and a.owner_type = 'chappi'   and a.purpose = 'launch_budget');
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

-- --------------------------------------------- 5. settlement matching
create unique index if not exists breaks_open_unique
  on payments.reconciliation_breaks (partner, business_date, kind, reference) where status = 'open';

create or replace function payments.match_settlement(p_file uuid) returns int
language plpgsql as $$
declare
  f      payments.settlement_files%rowtype;
  before int;
  after  int;
begin
  select * into f from payments.settlement_files where id = p_file;
  if not found then raise exception 'settlement file % not found', p_file; end if;
  select count(*) into before from payments.reconciliation_breaks where partner = f.partner and business_date = f.business_date;

  -- Lines that match a ledger-side record by reference and amount.
  update payments.settlement_lines l set matched = true
   where l.file_id = p_file and not l.matched and (
         (l.kind = 'collection' and exists (select 1 from payments.collections c
            where c.partner = f.partner and c.partner_ref = l.partner_ref and c.amount_kobo = l.amount_kobo))
      or (l.kind = 'payout' and exists (select 1 from payments.payout_lines p
            where p.partner_ref = l.partner_ref and p.amount_kobo = l.amount_kobo)));

  -- Same reference, different amount.
  insert into payments.reconciliation_breaks (partner, business_date, kind, reference, expected_kobo, actual_kobo)
  select f.partner, f.business_date, 'amount_mismatch', l.partner_ref, c.amount_kobo, l.amount_kobo
    from payments.settlement_lines l
    join payments.collections c on c.partner = f.partner and c.partner_ref = l.partner_ref
   where l.file_id = p_file and l.kind = 'collection' and not l.matched
  on conflict do nothing;

  -- At the partner, not in Chappi's records.
  insert into payments.reconciliation_breaks (partner, business_date, kind, reference, actual_kobo)
  select f.partner, f.business_date, 'missing_in_ledger', l.partner_ref, l.amount_kobo
    from payments.settlement_lines l
   where l.file_id = p_file and not l.matched and l.kind in ('collection', 'payout')
     and not exists (select 1 from payments.collections c where c.partner = f.partner and c.partner_ref = l.partner_ref)
     and not exists (select 1 from payments.payout_lines p where p.partner_ref = l.partner_ref)
  on conflict do nothing;

  -- In Chappi's records for that day, not in the partner's file.
  insert into payments.reconciliation_breaks (partner, business_date, kind, reference, expected_kobo)
  select f.partner, f.business_date, 'missing_at_partner', c.partner_ref, c.amount_kobo
    from payments.collections c
   where c.partner = f.partner and platform.lagos_date(c.received_at) = f.business_date
     and not exists (select 1 from payments.settlement_lines l
                      where l.file_id = p_file and l.kind = 'collection' and l.partner_ref = c.partner_ref)
  on conflict do nothing;

  select count(*) into after from payments.reconciliation_breaks where partner = f.partner and business_date = f.business_date;
  return after - before;
end $$;
comment on function payments.match_settlement(uuid) is
  'Matches an imported settlement file against collections and payouts and records every break. Safe to run twice. Fetching the file from the bank is the application''s job (T11).';

-- ------------------------------------------------------------- grants
grant execute on function ledger.spend_points(uuid, bigint, uuid), ledger.expire_points(timestamptz) to svc_ledger;
grant execute on function payments.match_settlement(uuid) to svc_payments;
revoke delete on ledger.point_lots from svc_ledger;
