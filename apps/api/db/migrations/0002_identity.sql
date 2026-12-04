-- 0002 Identity
-- People, devices, memberships of stores, brands and suppliers, shopper
-- profiles, transaction PINs, consent history, refresh tokens, deletion.

create table identity.users (
  id                uuid primary key default platform.uuid_v7(),
  phone_hash        bytea unique,                 -- HMAC of E.164 phone, for lookup
  phone_enc         bytea,                        -- encrypted E.164 phone
  keycloak_subject  text unique,                  -- web users (brand, supplier, ops)
  status            text not null default 'active'
                    check (status in ('active', 'suspended', 'deleted')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  check (phone_hash is not null or keycloak_subject is not null),
  check ((phone_hash is null) = (phone_enc is null)),
  check ((status = 'deleted') = (deleted_at is not null))
);
create trigger users_updated before update on identity.users
  for each row execute function platform.set_updated_at();
comment on table identity.users is
  'Every person: shoppers, merchant owners, staff, brand and supplier users, Chappi teams. Phone numbers are stored only encrypted.';

create table identity.shopper_profiles (
  user_id      uuid primary key references identity.users (id),
  name_enc     bytea not null,
  home_area_id uuid,                              -- reference.areas(id)
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger shopper_profiles_updated before update on identity.shopper_profiles
  for each row execute function platform.set_updated_at();

create table identity.devices (
  id             uuid primary key default platform.uuid_v7(),
  user_id        uuid not null references identity.users (id),
  platform       text not null check (platform in ('ios', 'android', 'web')),
  app            text not null check (app in ('shopper', 'merchant', 'brand_hub', 'supplier_portal', 'ops_console')),
  push_token_enc bytea,
  trusted        boolean not null default false,  -- a registered shop device for staff PIN sign-in
  registered_at  timestamptz not null default now(),
  last_seen_at   timestamptz
);
create index devices_user_idx on identity.devices (user_id);

-- A person's role inside an organisation: a store, a brand, a supplier or Chappi.
create table identity.memberships (
  id         uuid primary key default platform.uuid_v7(),
  user_id    uuid not null references identity.users (id),
  org_type   text not null check (org_type in ('store', 'brand', 'supplier', 'chappi')),
  org_id     uuid not null,                       -- offers.stores, catalogue.brands, supply.suppliers, or a fixed Chappi id
  role       text not null check (role in (
               'owner', 'store_manager', 'cashier',
               'brand_admin', 'brand_member', 'brand_finance', 'agency',
               'supplier_admin', 'supplier_member',
               'ops_catalogue', 'ops_field', 'ops_risk', 'ops_finance', 'ops_support', 'ops_admin')),
  pin_hash   bytea,                               -- staff PIN, store memberships only
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  check (
    (org_type = 'store'    and role in ('owner', 'store_manager', 'cashier')) or
    (org_type = 'brand'    and role in ('brand_admin', 'brand_member', 'brand_finance', 'agency')) or
    (org_type = 'supplier' and role in ('supplier_admin', 'supplier_member')) or
    (org_type = 'chappi'   and role like 'ops\_%')
  ),
  check (pin_hash is null or org_type = 'store')
);
create unique index memberships_active_uq on identity.memberships (user_id, org_type, org_id)
  where revoked_at is null;
create index memberships_org_idx on identity.memberships (org_type, org_id) where revoked_at is null;

create table identity.transaction_pins (
  user_id           uuid primary key references identity.users (id),
  pin_hash          bytea not null,
  failed_attempts   int not null default 0 check (failed_attempts between 0 and 5),
  locked_until      timestamptz,
  biometric_enabled boolean not null default false,
  updated_at        timestamptz not null default now()
);
create trigger transaction_pins_updated before update on identity.transaction_pins
  for each row execute function platform.set_updated_at();
comment on table identity.transaction_pins is
  'Shopper 4-digit PIN (hashed) approving redemptions and payments with points; locked 30 minutes after 5 wrong tries.';

-- Consent is a history, never overwritten. The current state is the latest row per purpose.
create table identity.consents (
  id             uuid primary key default platform.uuid_v7(),
  user_id        uuid not null references identity.users (id),
  purpose        text not null check (purpose in (
                   'terms', 'privacy', 'campaign_data', 'marketing', 'credit_data_share')),
  granted        boolean not null,
  policy_version text not null,
  source         text not null check (source in ('shopper_app', 'merchant_app', 'web', 'ussd', 'ops')),
  recorded_at    timestamptz not null default now()
);
create index consents_user_purpose_idx on identity.consents (user_id, purpose, recorded_at desc);
create trigger consents_append_only before update or delete on identity.consents
  for each row execute function platform.forbid_change();

create view identity.current_consents as
  select distinct on (user_id, purpose) user_id, purpose, granted, policy_version, recorded_at
  from identity.consents
  order by user_id, purpose, recorded_at desc;

create table identity.refresh_tokens (
  id         uuid primary key default platform.uuid_v7(),
  user_id    uuid not null references identity.users (id),
  device_id  uuid references identity.devices (id),
  token_hash bytea not null unique,
  issued_at  timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > issued_at)
);
create index refresh_tokens_user_idx on identity.refresh_tokens (user_id) where revoked_at is null;

create table identity.deletion_requests (
  id           uuid primary key default platform.uuid_v7(),
  user_id      uuid not null references identity.users (id),
  requested_at timestamptz not null default now(),
  status       text not null default 'received'
               check (status in ('received', 'in_progress', 'completed', 'refused')),
  completed_at timestamptz,
  note         text,
  check ((status = 'completed') = (completed_at is not null))
);

select platform.create_outbox('identity');
