-- 0033 Support (support tickets for shoppers, stores and distributors)
-- A ticket is a conversation with Chappi support. The customer's unanswered message starts the
-- wait clock; a reply from support stops it. Resolving needs a note and a person, and goes in
-- the audit log.

create schema if not exists support;

create table support.tickets (
  id             uuid primary key default platform.uuid_v7(),
  subject        text not null check (length(subject) between 3 and 120),
  channel        text not null default 'app' check (channel in ('app', 'whatsapp', 'phone', 'portal')),
  from_user_id   uuid not null,                  -- identity.users(id)
  store_id       uuid,                           -- offers.stores(id), when a store asked
  shopper_id     uuid,                           -- identity.users(id), when a shopper asked
  status         text not null default 'open' check (status in ('open', 'resolved')),
  opened_at      timestamptz not null default now(),
  waiting_since  timestamptz,
  resolution     text,
  resolved_by    uuid,                           -- identity.users(id)
  resolved_at    timestamptz,
  check ((status = 'resolved') = (resolved_at is not null and resolved_by is not null and resolution is not null)),
  check (resolution is null or length(resolution) between 3 and 1000),
  check (status = 'open' or waiting_since is null),
  check (store_id is not null or shopper_id is not null)
);
create index tickets_open_waiting_idx on support.tickets (waiting_since) where status = 'open';
create index tickets_from_idx on support.tickets (from_user_id, opened_at);

create table support.messages (
  id             uuid primary key default platform.uuid_v7(),
  ticket_id      uuid not null references support.tickets (id),
  from_side      text not null check (from_side in ('customer', 'support')),
  author_user_id uuid not null,                  -- identity.users(id)
  author_name    text not null,
  text           text not null check (length(text) between 1 and 2000),
  at             timestamptz not null default now()
);
create index messages_ticket_idx on support.messages (ticket_id, at);
create trigger messages_append_only before update or delete on support.messages
  for each row execute function platform.forbid_change();

select platform.create_outbox('support');
