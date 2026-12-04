-- 0001 Foundation
-- Extensions, one schema per service, database roles, shared helpers,
-- reference data, the audit log and the gateway's idempotency store.
--
-- Conventions used in every later migration:
--   * Primary keys are time-ordered UUIDs from platform.uuid_v7().
--   * Money is bigint kobo. Never numeric, never float.
--   * Status columns are text with CHECK constraints, not enum types,
--     so a new status is a one-line migration.
--   * Foreign keys exist only inside a schema. A column that points at
--     another service's record is a plain uuid with a COMMENT naming it,
--     so any service can later move to its own database.
--   * Every schema that publishes events has its own outbox table,
--     written in the same transaction as the change it announces.
--   * Personal data (phone, name, bank details) is stored encrypted by the
--     application (bytea *_enc) with a keyed hash (*_hash) for lookups.

create schema if not exists extensions;
create extension if not exists pgcrypto  with schema extensions;
create extension if not exists citext    with schema extensions;
create extension if not exists btree_gist with schema extensions;
create extension if not exists postgis   with schema extensions;

-- ---------------------------------------------------------------- schemas
create schema if not exists platform;      -- shared helper functions only
create schema if not exists reference;     -- read-only reference data
create schema if not exists audit;         -- append-only record of human actions
create schema if not exists gateway;       -- idempotency store
create schema if not exists identity;
create schema if not exists catalogue;
create schema if not exists offers;        -- stores, offers, stock, Chappi Store shifts
create schema if not exists verification;
create schema if not exists ledger;
create schema if not exists campaigns;
create schema if not exists payments;
create schema if not exists orders;        -- shopping lists, orders, delivery jobs
create schema if not exists supply;
create schema if not exists bills;
create schema if not exists risk;
create schema if not exists notify;
create schema if not exists credit;

-- ------------------------------------------------------------------ roles
-- NOLOGIN group roles. Login users and passwords are created by Terraform
-- and Secrets Manager, never in migrations.
do $$
declare r text;
begin
  foreach r in array array[
    'chappi_migrator', 'chappi_api', 'chappi_readonly',
    'svc_gateway', 'svc_identity', 'svc_catalogue', 'svc_offers', 'svc_verification',
    'svc_ledger', 'svc_campaigns', 'svc_payments', 'svc_orders', 'svc_supply',
    'svc_bills', 'svc_risk', 'svc_notify', 'svc_credit', 'svc_audit'
  ] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers
-- Time-ordered UUID (version 7): keeps index inserts at the end of the
-- b-tree, which matters for sales, entries and events.
create or replace function platform.uuid_v7() returns uuid
language sql volatile as $$
  select encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid())          -- version 4 bits, turned into 7 below
        placing substring(int8send((extract(epoch from clock_timestamp()) * 1000)::bigint) from 3)
        from 1 for 6),
      52, 1), 53, 1), 'hex')::uuid;
$$;

create or replace function platform.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Append-only guard for ledgers, logs and history tables.
create or replace function platform.forbid_change() returns trigger
language plpgsql as $$
begin
  raise exception 'table %.% is append-only: % is not allowed',
    tg_table_schema, tg_table_name, tg_op
    using errcode = 'restrict_violation';
end $$;

-- Lagos business date for a timestamp, used for buyer-days and daily closes.
create or replace function platform.lagos_date(ts timestamptz) returns date
language sql immutable as $$ select (ts at time zone 'Africa/Lagos')::date $$;

-- Creates <schema>.outbox. Called once per publishing schema.
create or replace function platform.create_outbox(target_schema text) returns void
language plpgsql as $$
begin
  execute format($f$
    create table if not exists %1$I.outbox (
      id             uuid primary key default platform.uuid_v7(),
      aggregate_type text        not null,
      aggregate_id   uuid        not null,
      event_type     text        not null check (event_type ~ '^[a-z_]+\.[a-z_]+$'),
      payload        jsonb       not null,
      created_at     timestamptz not null default now(),
      published_at   timestamptz,
      attempts       int         not null default 0 check (attempts >= 0),
      last_error     text
    );
    create index if not exists outbox_unpublished_idx
      on %1$I.outbox (created_at) where published_at is null;
    comment on table %1$I.outbox is
      'Events written in the same transaction as the change they announce; the publisher sends rows where published_at is null.';
  $f$, target_schema);
end $$;

-- --------------------------------------------------------- reference data
create table reference.areas (
  id         uuid primary key default platform.uuid_v7(),
  parent_id  uuid references reference.areas (id),
  kind       text not null check (kind in ('country', 'state', 'city', 'lga', 'neighbourhood')),
  name       text not null,
  code       text unique,
  boundary   extensions.geography(MultiPolygon, 4326),
  unique (parent_id, kind, name)
);
create index areas_boundary_gix on reference.areas using gist (boundary);
comment on table reference.areas is
  'States, cities, LGAs and neighbourhoods. Home areas, campaign areas, supplier areas and switch-on cities point here.';

create table reference.public_holidays (
  holiday_date date primary key,
  name         text not null
);
comment on table reference.public_holidays is 'Nigerian public holidays; payouts only run on working days.';

-- ------------------------------------------------------------------ audit
create table audit.audit_log (
  id            uuid primary key default platform.uuid_v7(),
  at            timestamptz not null default now(),
  actor_user_id uuid not null,      -- identity.users(id)
  actor_role    text not null,
  action        text not null,
  entity_schema text not null,
  entity_table  text not null,
  entity_id     uuid not null,
  reason        text not null check (length(reason) >= 3),
  before_state  jsonb,
  after_state   jsonb,
  request_id    uuid
);
create index audit_log_entity_idx on audit.audit_log (entity_schema, entity_table, entity_id, at);
create index audit_log_actor_idx  on audit.audit_log (actor_user_id, at);
create trigger audit_log_append_only before update or delete on audit.audit_log
  for each row execute function platform.forbid_change();
comment on table audit.audit_log is 'Every action a person takes in the Ops console, Brand Hub or Supplier portal. Cannot be edited.';

-- ---------------------------------------------------------------- gateway
create table gateway.idempotency_keys (
  caller_id       uuid        not null,
  key             text        not null check (length(key) between 8 and 200),
  method          text        not null,
  path            text        not null,
  request_hash    bytea       not null,
  response_status int,
  response_body   jsonb,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '7 days',
  primary key (caller_id, key)
);
create index idempotency_expiry_idx on gateway.idempotency_keys (expires_at);
comment on table gateway.idempotency_keys is
  'Stored response for each Idempotency-Key; a repeat request returns it without writing again.';

-- ------------------------------------------------------ migration history
create table if not exists platform.schema_migrations (
  filename   text primary key,
  checksum   text not null,
  applied_at timestamptz not null default now()
);
