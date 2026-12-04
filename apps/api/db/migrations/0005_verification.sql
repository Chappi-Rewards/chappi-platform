-- 0005 Verification
-- Sales with their lines, single-use sale QR codes, phone-code attempts.
-- Nothing downstream reads a sale that is not verified.

create table verification.sales (
  id                  uuid primary key,           -- generated on the phone, so a resend is the same sale
  store_id            uuid not null,              -- offers.stores(id)
  cashier_user_id     uuid not null,              -- identity.users(id)
  customer_user_id    uuid,                       -- identity.users(id); set on verification
  channel             text not null check (channel in ('in_store', 'online')),
  method              text check (method in ('sale_qr', 'phone_code', 'payment', 'order_handover')),
  status              text not null default 'open'
                      check (status in ('open', 'verified', 'unverified', 'reversed')),
  total_kobo          bigint not null check (total_kobo > 0),
  offline             boolean not null default false,
  created_on_device_at timestamptz not null,
  created_at          timestamptz not null default now(),
  verified_at         timestamptz,
  reversed_at         timestamptz,
  reversal_reason     text,
  order_id            uuid,                       -- orders.orders(id) for online sales
  check ((status in ('verified', 'reversed')) = (verified_at is not null)),
  check (status <> 'verified' or (customer_user_id is not null and method is not null)),
  check ((status = 'reversed') = (reversed_at is not null and reversal_reason is not null)),
  check (channel <> 'online' or order_id is not null)
);
create index sales_store_idx on verification.sales (store_id, created_at);
create index sales_customer_idx on verification.sales (customer_user_id, verified_at) where status = 'verified';
create index sales_open_offline_idx on verification.sales (created_at) where status = 'open' and offline;

-- Allowed status changes: open -> verified | unverified ; verified -> reversed. Nothing else.
create or replace function verification.guard_sale_status() returns trigger
language plpgsql as $$
begin
  if new.status = old.status then
    if old.status <> 'open' and (new.total_kobo <> old.total_kobo or new.store_id <> old.store_id
        or new.customer_user_id is distinct from old.customer_user_id) then
      raise exception 'sale % is %, its facts cannot change', old.id, old.status using errcode = 'check_violation';
    end if;
    return new;
  end if;
  if (old.status = 'open' and new.status in ('verified', 'unverified'))
     or (old.status = 'verified' and new.status = 'reversed') then
    return new;
  end if;
  raise exception 'sale % cannot move from % to %', old.id, old.status, new.status using errcode = 'check_violation';
end $$;
create trigger sales_status_guard before update on verification.sales
  for each row execute function verification.guard_sale_status();
create trigger sales_no_delete before delete on verification.sales
  for each row execute function platform.forbid_change();

create table verification.sale_lines (
  id                uuid primary key default platform.uuid_v7(),
  sale_id           uuid not null references verification.sales (id),
  line_no           int  not null check (line_no between 1 and 200),
  offer_id          uuid,                         -- offers.offers(id)
  product_id        uuid not null,                -- catalogue.products(id)
  gtin              text,                         -- copied at sale time; null for unbarcoded goods
  quantity          int  not null check (quantity > 0),
  unit_price_kobo   bigint not null check (unit_price_kobo > 0),
  line_total_kobo   bigint generated always as (quantity * unit_price_kobo) stored,
  campaign_eligible boolean generated always as (gtin is not null) stored,
  unique (sale_id, line_no)
);
create index sale_lines_product_idx on verification.sale_lines (product_id);

-- Lines are frozen once the sale leaves 'open'.
create or replace function verification.guard_sale_lines() returns trigger
language plpgsql as $$
declare s text;
begin
  if tg_op = 'DELETE' then
    select status into s from verification.sales where id = old.sale_id;
  else
    select status into s from verification.sales where id = new.sale_id;
  end if;
  if s <> 'open' then
    raise exception 'sale lines are frozen once the sale is %', s using errcode = 'restrict_violation';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger sale_lines_frozen before insert or update or delete on verification.sale_lines
  for each row execute function verification.guard_sale_lines();

-- The sale total must equal its lines when the sale is verified.
create or replace function verification.check_sale_total() returns trigger
language plpgsql as $$
declare lines_total bigint;
begin
  if new.status = 'verified' and old.status = 'open' then
    select coalesce(sum(line_total_kobo), 0) into lines_total from verification.sale_lines where sale_id = new.id;
    if lines_total <> new.total_kobo then
      raise exception 'sale % total % does not match its lines %', new.id, new.total_kobo, lines_total
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;
create trigger sales_total_matches_lines before update on verification.sales
  for each row execute function verification.check_sale_total();

-- Single-use sale QR: expires 15 minutes after issue, claimed once.
create table verification.sale_qr (
  id                 uuid primary key default platform.uuid_v7(),
  sale_id            uuid not null unique references verification.sales (id),
  token_hash         bytea not null unique,
  issued_at          timestamptz not null default now(),
  expires_at         timestamptz not null,
  claimed_by_user_id uuid,                        -- identity.users(id)
  claimed_at         timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '15 minutes'),
  check ((claimed_at is null) = (claimed_by_user_id is null)),
  check (claimed_at is null or claimed_at <= expires_at)
);

create or replace function verification.guard_sale_qr() returns trigger
language plpgsql as $$
begin
  if old.claimed_at is not null then
    raise exception 'sale QR % is already claimed', old.id using errcode = 'restrict_violation';
  end if;
  if new.token_hash <> old.token_hash or new.expires_at <> old.expires_at or new.sale_id <> old.sale_id then
    raise exception 'sale QR % cannot be altered', old.id using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger sale_qr_single_claim before update on verification.sale_qr
  for each row execute function verification.guard_sale_qr();
create trigger sale_qr_no_delete before delete on verification.sale_qr
  for each row execute function platform.forbid_change();

-- Phone-code fallback. The code itself lives in Redis; this records the attempt.
create table verification.phone_code_attempts (
  id           uuid primary key default platform.uuid_v7(),
  sale_id      uuid not null references verification.sales (id),
  phone_hash   bytea not null,
  sent_at      timestamptz not null default now(),
  expires_at   timestamptz not null,
  attempts     int not null default 0 check (attempts between 0 and 5),
  confirmed_at timestamptz,
  check (expires_at > sent_at)
);
create index phone_code_sale_idx on verification.phone_code_attempts (sale_id);

select platform.create_outbox('verification');
