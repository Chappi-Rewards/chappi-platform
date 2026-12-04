-- 0013 Bank partner
-- The money moves through a licensed bank running Peerless SeaBaas
-- (Sterling Bank first, The Alternative Bank as fallback), replacing the
-- payment gateways named in 0008.

alter table payments.shop_accounts drop constraint shop_accounts_partner_check;
alter table payments.shop_accounts add constraint shop_accounts_partner_check
  check (partner in ('sterling', 'altbank'));
comment on column payments.shop_accounts.partner is
  'Licensed bank holding the account. Both run Peerless SeaBaas as their core banking system.';
