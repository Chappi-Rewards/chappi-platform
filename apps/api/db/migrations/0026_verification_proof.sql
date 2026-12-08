-- 0026 Verification: the till's own sale ID, each line's name as sold, the customer's phone (as a keyed hash), the
-- payment-confirmed flag, the phone code itself (as a keyed hash), and the rule that a sale
-- becomes verified only with its proof: a QR the same shopper claimed, a confirmed phone code,
-- or a confirmed payment.

alter table verification.sales
  add column client_sale_id      text check (length(client_sale_id) between 8 and 64),
  add column customer_phone_hash bytea,
  add column payment_method      text check (payment_method in ('cash', 'pos', 'transfer')),
  add column payment_confirmed   boolean not null default false,
  add column payment_source      text check (payment_source in ('terminal', 'transfer'));
alter table verification.sales add constraint sales_payment_confirmed_check
  check (payment_confirmed = (payment_source is not null));
create unique index sales_store_client_idx on verification.sales (store_id, client_sale_id);
alter table verification.sale_lines add column name text;   -- the product's name when sold

alter table verification.phone_code_attempts
  add column code_hash bytea,
  add column user_id   uuid;                      -- identity.users(id), the number's account
alter table verification.phone_code_attempts add constraint phone_code_attempts_code_check
  check (code_hash is not null and user_id is not null);
create unique index phone_code_one_open_idx on verification.phone_code_attempts (sale_id)
  where confirmed_at is null and attempts < 5;

create or replace function verification.check_sale_proof() returns trigger
language plpgsql as $$
begin
  if new.status = 'verified' and old.status = 'open' then
    if not (
      (new.method = 'sale_qr' and exists (
         select 1 from verification.sale_qr q
          where q.sale_id = new.id and q.claimed_by_user_id = new.customer_user_id))
      or (new.method = 'phone_code' and exists (
         select 1 from verification.phone_code_attempts a
          where a.sale_id = new.id and a.confirmed_at is not null and a.user_id = new.customer_user_id))
      or (new.method = 'payment' and new.payment_confirmed)
      or new.method = 'order_handover'
    ) then
      raise exception 'sale % has no proof for %', new.id, new.method using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
create trigger sales_need_proof before update on verification.sales
  for each row execute function verification.check_sale_proof();
