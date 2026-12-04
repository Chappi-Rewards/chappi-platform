-- 0003 Catalogue
-- The master catalogue: one record per product, brands, categories, the
-- review queue, brand claims, search synonyms and starter lists.

create table catalogue.brands (
  id           uuid primary key default platform.uuid_v7(),
  name         text not null unique,
  manufacturer text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  created_at   timestamptz not null default now()
);
comment on table catalogue.brands is 'A brand is also the organisation that signs in to Brand Hub and runs campaigns.';

create table catalogue.categories (
  id        uuid primary key default platform.uuid_v7(),
  parent_id uuid references catalogue.categories (id),
  name      text not null,
  slug      text not null unique check (slug ~ '^[a-z0-9-]+$')
);

create table catalogue.products (
  id            uuid primary key default platform.uuid_v7(),
  gtin          text unique check (gtin ~ '^[0-9]{8}$|^[0-9]{12,14}$'),
  chappi_code   text unique check (chappi_code ~ '^CH[0-9]{8}$'),
  brand_id      uuid references catalogue.brands (id),
  category_id   uuid not null references catalogue.categories (id),
  name          text not null,
  size_value    numeric(12, 3) check (size_value > 0),
  size_unit     text check (size_unit in ('g', 'kg', 'ml', 'l', 'piece', 'pack', 'sachet', 'carton', 'mudu', 'basket', 'portion')),
  status        text not null default 'pending'
                check (status in ('pending', 'active', 'merged', 'rejected', 'retired')),
  merged_into   uuid references catalogue.products (id),
  source        text not null check (source in ('gs1', 'merchant_scan', 'merchant_photo', 'brand', 'ops')),
  -- Only barcoded products can carry brand campaigns (operating rules: verification).
  campaign_eligible boolean generated always as (gtin is not null) stored,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (gtin is not null or chappi_code is not null),
  check ((status = 'merged') = (merged_into is not null)),
  check (merged_into is null or merged_into <> id),
  check ((size_value is null) = (size_unit is null))
);
create index products_brand_idx on catalogue.products (brand_id);
create index products_category_idx on catalogue.products (category_id) where status = 'active';
create trigger products_updated before update on catalogue.products
  for each row execute function platform.set_updated_at();
comment on table catalogue.products is
  'One record per product, keyed by GTIN, or by a Chappi code for unbarcoded goods. Stores never create duplicates.';

create sequence catalogue.chappi_code_seq;
create or replace function catalogue.next_chappi_code() returns text
language sql volatile as $$ select 'CH' || lpad(nextval('catalogue.chappi_code_seq')::text, 8, '0') $$;

create table catalogue.product_images (
  id         uuid primary key default platform.uuid_v7(),
  product_id uuid not null references catalogue.products (id),
  url        text not null,
  kind       text not null check (kind in ('official', 'merchant', 'ops')),
  position   int  not null default 0 check (position >= 0),
  approved   boolean not null default false,
  created_at timestamptz not null default now()
);
create index product_images_product_idx on catalogue.product_images (product_id, position);

-- Review queue: products scanned or photographed by merchants that the catalogue does not hold.
create table catalogue.product_submissions (
  id                  uuid primary key default platform.uuid_v7(),
  submitted_by        uuid not null,              -- identity.users(id)
  store_id            uuid,                       -- offers.stores(id)
  gtin                text check (gtin ~ '^[0-9]{8}$|^[0-9]{12,14}$'),
  photo_url           text,
  proposed_name       text not null,
  status              text not null default 'pending'
                      check (status in ('pending', 'approved', 'merged', 'rejected')),
  resolved_product_id uuid references catalogue.products (id),
  reviewed_by         uuid,                       -- identity.users(id)
  reviewed_at         timestamptz,
  created_at          timestamptz not null default now(),
  check (gtin is not null or photo_url is not null),
  check ((status = 'pending') = (reviewed_at is null)),
  check (status not in ('approved', 'merged') or resolved_product_id is not null)
);
create index submissions_pending_idx on catalogue.product_submissions (created_at) where status = 'pending';

create table catalogue.brand_claims (
  id          uuid primary key default platform.uuid_v7(),
  brand_id    uuid not null references catalogue.brands (id),
  product_id  uuid not null references catalogue.products (id),
  status      text not null default 'requested'
              check (status in ('requested', 'approved', 'rejected', 'expired')),
  valid_from  date,
  valid_until date,
  approved_by uuid,                               -- identity.users(id)
  created_at  timestamptz not null default now(),
  check (status <> 'approved' or (valid_from is not null and valid_until > valid_from))
);
create unique index brand_claims_one_active on catalogue.brand_claims (product_id) where status = 'approved';
comment on table catalogue.brand_claims is 'A brand pays N50,000 a year per claimed product (revenue line: catalogue claim).';

create table catalogue.synonyms (
  id          uuid primary key default platform.uuid_v7(),
  term        text not null,
  language    text not null check (language in ('en', 'pcm', 'yo', 'ha', 'ig')),
  product_id  uuid references catalogue.products (id),
  category_id uuid references catalogue.categories (id),
  check ((product_id is null) <> (category_id is null)),
  unique (term, language, product_id, category_id)
);

create table catalogue.starter_lists (
  id        uuid primary key default platform.uuid_v7(),
  shop_type text not null unique check (shop_type in ('provisions', 'pharmacy', 'bukka', 'beauty', 'other'))
);

create table catalogue.starter_list_items (
  starter_list_id uuid not null references catalogue.starter_lists (id),
  product_id      uuid not null references catalogue.products (id),
  position        int  not null check (position between 1 and 200),
  primary key (starter_list_id, product_id),
  unique (starter_list_id, position)
);

select platform.create_outbox('catalogue');
