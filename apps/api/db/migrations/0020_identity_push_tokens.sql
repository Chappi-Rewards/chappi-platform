-- 0020 Identity: push tokens for Notifications. A phone's token is found by its hash, so the
-- same phone registering again (or for another person) updates one row. The field app joins the
-- apps a device can belong to.

alter table identity.devices add column push_token_hash bytea unique;
alter table identity.devices add constraint devices_push_token_check
  check ((push_token_enc is null) = (push_token_hash is null));
alter table identity.devices drop constraint devices_app_check;
alter table identity.devices add constraint devices_app_check
  check (app in ('shopper', 'merchant', 'field', 'brand_hub', 'supplier_portal', 'ops_console'));
create index devices_push_user_idx on identity.devices (user_id)
  where push_token_hash is not null and revoked_at is null;
