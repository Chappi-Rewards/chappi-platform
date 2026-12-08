-- 0021 Catalogue: what a store proposes when it submits a product, the pending product it
-- creates, the reviewer's reason, the overdue alert, and trigram search for duplicates.

create extension if not exists pg_trgm with schema extensions;

alter table catalogue.product_submissions
  add column client_submission_id text check (length(client_submission_id) between 8 and 64),
  add column product_id         uuid references catalogue.products (id),
  add column proposed_brand     text,
  add column proposed_size      text,
  add column proposed_category  text,
  add column reason             text,
  add column alerted_at         timestamptz;
create unique index submissions_client_uq on catalogue.product_submissions (store_id, client_submission_id)
  where client_submission_id is not null;
create index submissions_product_idx on catalogue.product_submissions (product_id);
alter table catalogue.product_submissions add constraint submissions_rejection_reason_check
  check (status <> 'rejected' or length(trim(reason)) > 0);
-- A store may send an unbarcoded product without a photo (the merchant app has no camera step
-- for it yet); the catalogue team asks for one or rejects it in review.
alter table catalogue.product_submissions drop constraint product_submissions_check;

-- Where a submitted product waits until a reviewer files it.
insert into catalogue.categories (name, slug) values ('Uncategorised', 'uncategorised')
on conflict (slug) do nothing;

create index products_name_trgm on catalogue.products
  using gin (lower(name) extensions.gin_trgm_ops) where status in ('active', 'pending');
create index brands_name_lower on catalogue.brands (lower(name));
