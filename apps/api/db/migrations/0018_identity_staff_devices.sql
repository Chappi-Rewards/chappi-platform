-- 0018 Identity: field team roles, shop devices for staff PIN sign-in, and staff PIN rules.

-- The field team has agents, supervisors and city managers (field app, U02).
alter table identity.memberships drop constraint memberships_role_check;
alter table identity.memberships add constraint memberships_role_check check (role in (
  'owner', 'store_manager', 'cashier',
  'brand_admin', 'brand_member', 'brand_finance', 'agency',
  'supplier_admin', 'supplier_member',
  'ops_catalogue', 'ops_field', 'ops_field_supervisor', 'ops_city_manager',
  'ops_risk', 'ops_finance', 'ops_support', 'ops_admin'));

-- Only shop staff sign in with a PIN, and every one of them has one. The owner signs in by phone.
alter table identity.memberships add constraint memberships_staff_pin_check check (
  org_type <> 'store' or role = 'owner' or pin_hash is not null);
alter table identity.memberships add constraint memberships_owner_no_pin_check check (
  not (org_type = 'store' and role = 'owner') or pin_hash is null);

-- A shop device: registered by the owner for one store, proven by a secret only it holds.
alter table identity.devices add column store_id uuid;
alter table identity.devices add column secret_hash bytea unique;
alter table identity.devices add column revoked_at timestamptz;
alter table identity.devices add constraint devices_shop_check check (
  trusted = (store_id is not null and secret_hash is not null));
create index devices_store_idx on identity.devices (store_id) where store_id is not null and revoked_at is null;
comment on column identity.devices.secret_hash is
  'SHA-256 of the secret the shop device keeps; staff PIN sign-in needs it.';
