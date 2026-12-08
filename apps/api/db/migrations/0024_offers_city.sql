-- 0024 Offers and stock: the city and area a store trades in, as the apps show them. A store
-- that trades has both. Launch order is not encoded: every city is equal here.

alter table offers.stores
  add column city      text check (city in ('abuja', 'kaduna', 'kano')),
  add column area_name text check (length(trim(area_name)) > 0);
alter table offers.stores add constraint stores_trading_place_check
  check (status in ('onboarding', 'closed') or (city is not null and area_name is not null));
create index stores_city_idx on offers.stores (city) where status = 'active';
