-- 0039 Ops console (T18)
-- Notes ops staff keep on a merchant; each is kept as written.

create schema if not exists ops;

create table ops.merchant_notes (
  id         uuid primary key default platform.uuid_v7(),
  store_id   uuid not null,                       -- offers.stores(id)
  author_id  uuid not null,                       -- identity.users(id)
  author_name text not null,
  text       text not null check (length(trim(text)) between 3 and 1000),
  created_at timestamptz not null default now()
);
create index merchant_notes_store_idx on ops.merchant_notes (store_id, created_at);
create trigger merchant_notes_append_only before update or delete on ops.merchant_notes
  for each row execute function platform.forbid_change();

select platform.create_outbox('ops');
