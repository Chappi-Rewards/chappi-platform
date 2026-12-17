-- 0038 Field operations (T17)
-- Field people (agents, supervisors, city managers) and the kit hubs they draw from; the shops
-- planned for agents to visit; onboardings that become stores; kit requests; follow-up visits;
-- audits; ride-alongs; each city's launch checklist; and photos taken in the field.

create schema if not exists field;

create table field.hubs (
  id             uuid primary key default platform.uuid_v7(),
  name           text not null unique,
  city           text not null check (city in ('abuja', 'kaduna', 'kano')),
  qr_stands      int not null default 0 check (qr_stands >= 0),
  shelf_strips   int not null default 0 check (shelf_strips >= 0),
  door_stickers  int not null default 0 check (door_stickers >= 0),
  reorder_qr_stands     int not null default 20 check (reorder_qr_stands >= 0),
  reorder_shelf_strips  int not null default 100 check (reorder_shelf_strips >= 0),
  reorder_door_stickers int not null default 40 check (reorder_door_stickers >= 0)
);

create table field.people (
  user_id        uuid primary key,                -- identity.users(id)
  name           text not null check (length(trim(name)) > 0),
  kind           text not null check (kind in ('agent', 'supervisor', 'city_manager')),
  city           text not null check (city in ('abuja', 'kaduna', 'kano')),
  areas          text[] not null default '{}',
  supervisor_id  uuid references field.people (user_id),
  hub_id         uuid references field.hubs (id),
  monthly_target int not null default 0 check (monthly_target >= 0),
  bag_qr_stands     int not null default 0 check (bag_qr_stands >= 0),
  bag_shelf_strips  int not null default 0 check (bag_shelf_strips >= 0),
  bag_door_stickers int not null default 0 check (bag_door_stickers >= 0),
  check (kind <> 'agent' or (supervisor_id is not null and hub_id is not null))
);

create table field.prospects (
  id           uuid primary key default platform.uuid_v7(),
  agent_id     uuid not null references field.people (user_id),
  shop_name    text not null,
  area         text not null,
  landmark     text not null default '',
  planned_at   timestamptz,
  owner_name   text not null,
  phone_last4  text not null check (phone_last4 ~ '^[0-9]{4}$'),
  source       text not null check (source in ('field', 'rep_referral', 'walk_in')),
  referred_by  text,
  status       text not null default 'planned'
               check (status in ('planned', 'owner_not_in', 'not_interested', 'onboarding', 'onboarded')),
  reason       text check (reason in ('fees', 'no_smartphone', 'thinking', 'other')),
  check ((status = 'not_interested') = (reason is not null))
);

create table field.onboardings (
  id                   uuid primary key default platform.uuid_v7(),
  agent_id             uuid not null references field.people (user_id),
  client_onboarding_id text not null check (length(client_onboarding_id) between 8 and 64),
  prospect_id          uuid references field.prospects (id),
  shop_name            text not null,
  owner_name           text not null,
  owner_user_id        uuid not null unique,      -- identity.users(id): one onboarding per owner
  phone_last4          text not null,
  shop_type            text not null check (shop_type in ('provisions', 'kiosk', 'market_stall', 'pharmacy')),
  city                 text not null,
  area                 text not null,
  photo_url            text,
  lat                  double precision,
  lng                  double precision,
  accuracy_m           int,
  landmark             text,
  qr_stand             boolean,
  shelf_strips         int check (shelf_strips >= 0),
  door_sticker         boolean,
  products_added       int check (products_added >= 0),
  store_id             uuid unique,               -- offers.stores(id), made at the location step
  started_at           timestamptz not null default now(),
  finished_at          timestamptz,
  unique (agent_id, client_onboarding_id),
  check ((store_id is null) = (lat is null)),
  check (finished_at is null or (store_id is not null and qr_stand is not null))
);

create table field.kit_requests (
  id           uuid primary key default platform.uuid_v7(),
  agent_id     uuid not null references field.people (user_id),
  hub_id       uuid not null references field.hubs (id),
  item         text not null check (item in ('qrStands', 'shelfStrips', 'doorStickers')),
  quantity     int not null check (quantity between 1 and 500),
  status       text not null default 'requested' check (status in ('requested', 'collected')),
  requested_at timestamptz not null default now()
);

create table field.follow_up_visits (
  id        uuid primary key default platform.uuid_v7(),
  agent_id  uuid not null references field.people (user_id),
  store_id  uuid not null,
  visit_on  date not null,
  actions   text[] not null check (cardinality(actions) > 0 and actions <@ array['showed_sale', 'added_products', 'needs_support']),
  unique (store_id, visit_on)
);

create table field.audits (
  id            uuid primary key default platform.uuid_v7(),
  store_id      uuid not null,
  agent_id      uuid not null references field.people (user_id),
  kind          text not null check (kind in ('random', 'display_check', 'fraud_request')),
  campaign_name text,
  due_on        date not null,
  month         date not null check (extract(day from month) = 1),
  result        jsonb,
  submitted_at  timestamptz,
  check ((result is null) = (submitted_at is null))
);
create unique index audits_one_random_per_month on field.audits (store_id, month) where kind = 'random';

create table field.ride_alongs (
  agent_id      uuid not null references field.people (user_id),
  ride_on       date not null,
  supervisor_id uuid not null references field.people (user_id),
  booked_by     uuid not null,
  primary key (agent_id, ride_on)
);

create table field.cities (
  city         text primary key check (city in ('abuja', 'kaduna', 'kano')),
  launch_month date not null check (extract(day from launch_month) = 1),
  status       text not null default 'preparing' check (status in ('preparing', 'live'))
);
insert into field.cities (city, launch_month) values ('abuja', '2027-01-01'), ('kaduna', '2027-07-01'), ('kano', '2027-07-01');

create table field.checklist (
  city     text not null references field.cities (city),
  item_id  text not null check (item_id in ('city_manager_hired', 'hub_signed', 'distributors_signed', 'field_team_trained',
             'kit_printed', 'language_packs_checked', 'launch_campaign_lined_up', 'support_hours_cover_city',
             'intercity_security_protocol', 'launch_budget_released')),
  done_at  timestamptz not null default now(),
  done_by  uuid not null,
  note     text not null check (length(trim(note)) >= 3),
  primary key (city, item_id)
);
create trigger checklist_append_only before update or delete on field.checklist
  for each row execute function platform.forbid_change();

create table field.photos (
  id           uuid primary key default platform.uuid_v7(),
  uploaded_by  uuid not null,
  content_type text not null check (content_type = 'image/jpeg'),
  bytes        int not null check (bytes between 1 and 5242880),
  data         bytea,                              -- kept here by the database photo store only
  url          text not null,
  created_at   timestamptz not null default now()
);

select platform.create_outbox('field');
