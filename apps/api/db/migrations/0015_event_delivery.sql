-- Durable per-subscriber delivery state. Existing outbox tables remain unchanged.
create table platform.event_subscribers (
  source_schema text not null,
  subscriber text not null check (length(subscriber) > 0),
  registered_at timestamptz not null default clock_timestamp(),
  primary key (source_schema, subscriber)
);

create table platform.event_sequences (
  source_schema text not null,
  aggregate_id uuid not null,
  last_id uuid not null,
  primary key (source_schema, aggregate_id)
);

create table platform.event_deliveries (
  source_schema text not null,
  event_id uuid not null,
  subscriber text not null check (length(subscriber) > 0),
  status text not null default 'pending'
    check (status in ('pending', 'delivered', 'dead', 'discarded')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  primary key (source_schema, event_id, subscriber),
  foreign key (source_schema, subscriber)
    references platform.event_subscribers (source_schema, subscriber)
);

create table platform.dead_letters (
  source_schema text not null,
  event_id uuid not null,
  subscriber text not null,
  last_error text not null,
  failed_at timestamptz not null default now(),
  primary key (source_schema, event_id, subscriber),
  foreign key (source_schema, event_id, subscriber)
    references platform.event_deliveries (source_schema, event_id, subscriber)
);

create table platform.processed_events (
  source_schema text not null,
  event_id uuid not null,
  subscriber text not null,
  processed_at timestamptz not null default clock_timestamp(),
  primary key (source_schema, event_id, subscriber),
  foreign key (source_schema, event_id, subscriber)
    references platform.event_deliveries (source_schema, event_id, subscriber)
);

grant select, insert, update, delete on platform.event_subscribers,
  platform.event_sequences, platform.event_deliveries, platform.dead_letters,
  platform.processed_events
  to chappi_api;
