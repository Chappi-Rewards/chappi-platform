-- 0023 Catalogue: products waiting to be sent to the search index. The catalogue's own event
-- subscriber fills it from product events; the indexer empties it. A row with no product asks
-- for every product (synonyms changed).

create table catalogue.search_queue (
  id         uuid primary key default platform.uuid_v7(),
  product_id uuid,                                -- catalogue.products(id); null means all
  event_id   uuid not null unique,                -- the event that asked
  queued_at  timestamptz not null default now()
);
create index search_queue_order_idx on catalogue.search_queue (queued_at, id);
