-- 0034 Pilot campaigns (T22)
-- A brand's resend of the same campaign is the same campaign; a campaign runs in whole cities
-- and keeps what it has spent. Unspent budget is released when it ends or runs out
-- ('exhausted'). Each brand has one funding account at the partner bank. A tenth of matched
-- stores sit out each campaign as the comparison group. The merchant bonus posts into the
-- held account and is released after the hold.

alter table campaigns.campaigns add column client_campaign_id text;
alter table campaigns.campaigns add constraint campaigns_client_campaign_id_check
  check (client_campaign_id is null or length(client_campaign_id) between 8 and 64);
create unique index campaigns_one_per_brand_client_id on campaigns.campaigns (brand_id, client_campaign_id)
  where client_campaign_id is not null;

alter table campaigns.campaigns add column cities text[] not null default '{}';
alter table campaigns.campaigns add constraint campaigns_cities_check
  check (cities <@ array['abuja', 'kaduna', 'kano']::text[]);

alter table campaigns.campaigns drop constraint campaigns_status_check;
alter table campaigns.campaigns add constraint campaigns_status_check
  check (status in ('draft', 'scheduled', 'live', 'paused', 'ended', 'exhausted', 'cancelled'));

alter table campaigns.campaigns add column spent_kobo bigint not null default 0;
alter table campaigns.campaigns add column refunded_kobo bigint;
alter table campaigns.campaigns add constraint campaigns_spend_check
  check (spent_kobo >= 0 and spent_kobo <= budget_kobo
     and (refunded_kobo is null) = (status not in ('ended', 'exhausted', 'cancelled'))
     and (refunded_kobo is null or refunded_kobo = budget_kobo - spent_kobo or (status = 'ended' and spent_kobo = 0 and refunded_kobo = 0)));

create table campaigns.brand_wallets (
  brand_id       uuid primary key,                -- catalogue.brands(id)
  partner        text not null,
  bank_name      text not null,
  account_number text not null unique check (account_number ~ '^[0-9]{10}$'),
  account_name   text not null,
  created_at     timestamptz not null default now()
);

create table campaigns.wallet_fundings (
  partner     text not null,
  partner_ref text not null,
  brand_id    uuid not null references campaigns.brand_wallets (brand_id),
  amount_kobo bigint not null check (amount_kobo > 0),
  ledger_transaction_id uuid not null,            -- ledger.transactions(id)
  received_at timestamptz not null,
  primary key (partner, partner_ref)
);

create table campaigns.holdouts (
  campaign_id uuid not null references campaigns.campaigns (id),
  store_id    uuid not null,                      -- offers.stores(id)
  primary key (campaign_id, store_id)
);

alter table campaigns.rewards add column bonus_transaction_id uuid;
alter table campaigns.rewards add column release_transaction_id uuid;
alter table campaigns.rewards add column business_date date not null;
alter table campaigns.rewards add constraint rewards_release_check
  check ((release_transaction_id is null or status = 'released')
  and (status <> 'released' or merchant_bonus_kobo = 0 or release_transaction_id is not null)
  and ((merchant_bonus_kobo = 0) = (bonus_transaction_id is null)));
create index rewards_shopper_idx on campaigns.rewards (campaign_id, customer_user_id, product_id, business_date);

-- A held-out store never takes part in that campaign.
create function campaigns.refuse_holdout_join() returns trigger language plpgsql as $$
begin
  if new.opted_in_at is not null and exists (
    select 1 from campaigns.holdouts h where h.campaign_id = new.campaign_id and h.store_id = new.store_id) then
    raise exception 'store % sits out campaign %', new.store_id, new.campaign_id using errcode = '23514';
  end if;
  return new;
end $$;
create trigger campaign_stores_no_holdout before insert or update on campaigns.campaign_stores
  for each row execute function campaigns.refuse_holdout_join();
