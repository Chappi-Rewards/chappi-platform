-- 0010 Supply, bills and airtime, fraud and risk, notifications, credit

-- ------------------------------------------------------------------ supply
create table supply.suppliers (
  id         uuid primary key default platform.uuid_v7(),
  name       text not null,
  kind       text not null check (kind in ('distributor', 'wholesaler', 'manufacturer', 'chappi_retail')),
  status     text not null default 'active' check (status in ('onboarding', 'active', 'suspended')),
  created_at timestamptz not null default now()
);
create unique index suppliers_one_chappi_retail on supply.suppliers (kind) where kind = 'chappi_retail';

create table supply.supplier_areas (
  supplier_id uuid not null references supply.suppliers (id),
  area_id     uuid not null,                      -- reference.areas(id)
  primary key (supplier_id, area_id)
);

create table supply.supplier_offers (
  id            uuid primary key default platform.uuid_v7(),
  supplier_id   uuid not null references supply.suppliers (id),
  product_id    uuid not null,                    -- catalogue.products(id)
  price_kobo    bigint not null check (price_kobo > 0),
  min_order_qty int    not null default 1 check (min_order_qty > 0),
  active        boolean not null default true,
  updated_at    timestamptz not null default now(),
  unique (supplier_id, product_id)
);
create index supplier_offers_product_idx on supply.supplier_offers (product_id) where active;

create table supply.restock_orders (
  id                         uuid primary key default platform.uuid_v7(),
  store_id                   uuid not null,       -- offers.stores(id)
  supplier_id                uuid not null references supply.suppliers (id),
  status                     text not null default 'placed'
                             check (status in ('placed', 'accepted', 'declined', 'dispatched', 'delivered', 'cancelled')),
  total_kobo                 bigint not null check (total_kobo > 0),
  delivery_window            tstzrange,
  placed_at                  timestamptz not null default now(),
  accepted_at                timestamptz,
  delivered_confirmed_at     timestamptz,
  routing_fee_kobo           bigint check (routing_fee_kobo >= 0),
  routing_fee_transaction_id uuid,                -- ledger.transactions(id)
  -- The 1% routing fee is only ever charged on a delivered order.
  constraint routing_fee_only_when_delivered check (
    (routing_fee_transaction_id is null and routing_fee_kobo is null) or status = 'delivered'),
  check ((status = 'delivered') = (delivered_confirmed_at is not null))
);
create index restock_orders_supplier_idx on supply.restock_orders (supplier_id, status);

create table supply.restock_lines (
  id              uuid primary key default platform.uuid_v7(),
  restock_id      uuid not null references supply.restock_orders (id),
  product_id      uuid not null,
  quantity        int  not null check (quantity > 0),
  unit_price_kobo bigint not null check (unit_price_kobo > 0),
  unique (restock_id, product_id)
);

-- Chappi Retail switch-on per category and city (operating rules: managed supply).
create table supply.category_supply_status (
  category_id     uuid not null,                  -- catalogue.categories(id)
  city_area_id    uuid not null,                  -- reference.areas(id)
  status          text not null default 'off' check (status in ('off', 'on')),
  active_stores   int, supplier_credit_days int, gross_margin_bps int, credit_partner_live boolean,
  months_meeting  int not null default 0 check (months_meeting >= 0),
  months_failing  int not null default 0 check (months_failing >= 0),
  changed_at      timestamptz not null default now(),
  primary key (category_id, city_area_id),
  constraint switch_on_conditions check (
    status = 'off' or (active_stores >= 300 and supplier_credit_days >= 21
                       and gross_margin_bps >= 600 and credit_partner_live and months_meeting >= 3))
);

select platform.create_outbox('supply');

-- -------------------------------------------------------- bills and airtime
create table bills.purchases (
  id                       uuid primary key default platform.uuid_v7(),
  buyer_user_id            uuid,                  -- identity.users(id); null for walk-in cash at a merchant
  sold_by_store_id         uuid,                  -- offers.stores(id); null when the shopper buys in the app
  product_type             text not null check (product_type in ('airtime', 'data', 'electricity', 'tv')),
  provider                 text not null,
  recipient_enc            bytea not null,        -- phone number or meter number
  amount_kobo              bigint not null check (amount_kobo > 0),
  paid_with                text not null check (paid_with in ('cash', 'transfer', 'points')),
  aggregator               text not null,
  client_reference         uuid not null unique,  -- sent to the aggregator; a retry never buys twice
  aggregator_ref           text unique,
  status                   text not null default 'pending' check (status in ('pending', 'success', 'failed', 'refunded')),
  merchant_commission_kobo bigint check (merchant_commission_kobo >= 0),
  chappi_commission_kobo   bigint check (chappi_commission_kobo >= 0),
  token_enc                bytea,                 -- electricity token
  ledger_transaction_id    uuid,                  -- ledger.transactions(id)
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  check (buyer_user_id is not null or sold_by_store_id is not null),
  check (paid_with <> 'points' or buyer_user_id is not null)
);
create trigger purchases_updated before update on bills.purchases
  for each row execute function platform.set_updated_at();

create table bills.float_snapshots (
  id           uuid primary key default platform.uuid_v7(),
  aggregator   text not null,
  balance_kobo bigint not null,
  taken_at     timestamptz not null default now()
);

select platform.create_outbox('bills');

-- ---------------------------------------------------------- fraud and risk
create table risk.sale_checks (
  sale_id      uuid primary key,                  -- verification.sales(id)
  outcome      text not null check (outcome in ('clean', 'flagged')),
  reasons      text[] not null default '{}',
  rule_version int  not null,
  duration_ms  int  not null check (duration_ms >= 0),
  checked_at   timestamptz not null default now(),
  check ((outcome = 'flagged') = (cardinality(reasons) > 0))
);
create index sale_checks_flagged_idx on risk.sale_checks (checked_at) where outcome = 'flagged';

create table risk.store_baselines (
  store_id     uuid not null,
  product_id   uuid not null,
  weekly_units numeric(10, 2) not null check (weekly_units >= 0),
  computed_from date not null,
  computed_to   date not null,
  primary key (store_id, product_id),
  check (computed_to > computed_from)
);

create table risk.cases (
  id           uuid primary key default platform.uuid_v7(),
  subject_type text not null check (subject_type in ('store', 'customer')),
  subject_id   uuid not null,
  status       text not null default 'open' check (status in ('open', 'decided')),
  opened_at    timestamptz not null default now(),
  decision     text check (decision in ('release', 'claw_back', 'suspend', 'no_action')),
  decided_by   uuid,                              -- identity.users(id)
  decided_at   timestamptz,
  reason       text,
  check ((status = 'decided') = (decision is not null and decided_by is not null and decided_at is not null and reason is not null))
);
create unique index cases_one_open_per_subject on risk.cases (subject_type, subject_id) where status = 'open';

create table risk.case_evidence (
  id       uuid primary key default platform.uuid_v7(),
  case_id  uuid not null references risk.cases (id),
  kind     text not null check (kind in ('flagged_sale', 'audit_visit', 'photo', 'note', 'score')),
  ref      uuid,
  note     text,
  added_by uuid,
  added_at timestamptz not null default now()
);
create trigger case_evidence_append_only before update or delete on risk.case_evidence
  for each row execute function platform.forbid_change();

create table risk.store_scores (
  store_id  uuid not null,
  scored_on date not null,
  score     numeric(5, 4) not null check (score between 0 and 1),
  primary key (store_id, scored_on)
);

create table risk.audit_visits (
  id             uuid primary key default platform.uuid_v7(),
  store_id       uuid not null,
  reason         text not null check (reason in ('random', 'flagged', 'display_check')),
  scheduled_for  date not null,
  visited_at     timestamptz,
  visited_by     uuid,
  result         text check (result in ('matches', 'mismatch', 'closed')),
  photo_urls     text[] not null default '{}',
  check ((visited_at is null) = (result is null))
);

select platform.create_outbox('risk');

-- ----------------------------------------------------------- notifications
create table notify.templates (
  id       uuid primary key default platform.uuid_v7(),
  key      text not null,
  channel  text not null check (channel in ('push', 'sms', 'whatsapp', 'ussd', 'in_app')),
  locale   text not null default 'en',
  body     text not null,
  version  int  not null check (version > 0),
  active   boolean not null default true,
  unique (key, channel, locale, version)
);

create table notify.messages (
  id                uuid primary key default platform.uuid_v7(),
  recipient_user_id uuid,                         -- identity.users(id)
  recipient_hash    bytea,                        -- phone hash when there is no user yet
  template_key      text not null,
  data              jsonb not null default '{}',
  channels          text[] not null,
  read_at           timestamptz,                  -- in-app notification centre
  created_at        timestamptz not null default now(),
  check (recipient_user_id is not null or recipient_hash is not null),
  check (cardinality(channels) > 0)
);
create index messages_recipient_idx on notify.messages (recipient_user_id, created_at desc);
create index messages_unread_idx on notify.messages (recipient_user_id) where read_at is null;

create table notify.deliveries (
  id           uuid primary key default platform.uuid_v7(),
  message_id   uuid not null references notify.messages (id),
  channel      text not null check (channel in ('push', 'sms', 'whatsapp', 'ussd', 'in_app')),
  provider     text not null,
  provider_ref text,
  status       text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'failed')),
  attempted_at timestamptz not null default now(),
  final_at     timestamptz,
  error        text
);
create index deliveries_message_idx on notify.deliveries (message_id);

-- ------------------------------------------------------------------ credit
create table credit.applications (
  id             uuid primary key default platform.uuid_v7(),
  store_id       uuid not null,                   -- offers.stores(id)
  partner        text not null,
  consent_id     uuid not null,                   -- identity.consents(id), purpose credit_data_share
  requested_kobo bigint not null check (requested_kobo > 0),
  approved_kobo  bigint check (approved_kobo >= 0),
  status         text not null default 'submitted'
                 check (status in ('submitted', 'approved', 'declined', 'disbursed', 'repaid', 'defaulted')),
  partner_ref    text unique,
  created_at     timestamptz not null default now(),
  decided_at     timestamptz
);

create table credit.data_shares (
  id             uuid primary key default platform.uuid_v7(),
  application_id uuid not null references credit.applications (id),
  period_from    date not null,
  period_to      date not null,
  payload_hash   bytea not null,
  shared_at      timestamptz not null default now(),
  check (period_to >= period_from)
);
create trigger data_shares_append_only before update or delete on credit.data_shares
  for each row execute function platform.forbid_change();

create table credit.repayments (
  id                    uuid primary key default platform.uuid_v7(),
  application_id        uuid not null references credit.applications (id),
  due_date              date not null,
  amount_kobo           bigint not null check (amount_kobo > 0),
  deducted_kobo         bigint not null default 0 check (deducted_kobo >= 0),
  status                text not null default 'scheduled' check (status in ('scheduled', 'partial', 'paid', 'missed')),
  ledger_transaction_id uuid,
  unique (application_id, due_date),
  constraint repayment_never_over_deducted check (deducted_kobo <= amount_kobo)
);

select platform.create_outbox('credit');
