-- 0031 Order payments (T11)
-- A pickup order is paid by transfer to a one-time account at the shop accounts bank, or with
-- points approved by the shopper's PIN. Transfers are held for Chappi until handover, then
-- settled to the store less the commission, or refunded on cancel. Points are spent at handover.

alter table payments.checkouts add column method text;
alter table payments.checkouts add constraint checkouts_method_check
  check (method is null or method in ('transfer', 'points'));
alter table payments.checkouts add column bank_name text;
alter table payments.checkouts add column account_number text;
alter table payments.checkouts add constraint checkouts_account_number_check
  check (account_number is null or account_number ~ '^[0-9]{10}$');
alter table payments.checkouts add column account_name text;
alter table payments.checkouts add column expires_at timestamptz;
-- A transfer checkout names the account it is paid into.
alter table payments.checkouts add constraint checkouts_transfer_account_check
  check (method is distinct from 'transfer'
     or (bank_name is not null and account_number is not null and account_name is not null and expires_at is not null));
-- One live checkout per order.
create unique index checkouts_one_live_per_order on payments.checkouts (order_id)
  where order_id is not null and status in ('initiated', 'paid');

alter table payments.collections add column checkout_id uuid references payments.checkouts (id);

alter table ledger.accounts drop constraint accounts_purpose_check;
alter table ledger.accounts add constraint accounts_purpose_check check (purpose in (
  'points_merchant_funded', 'points_brand_funded', 'points_launch_funded', 'points_engagement_funded',
  'merchant_payable', 'merchant_bonus_held', 'brand_wallet', 'supplier_payable',
  'cash_at_partner', 'partner_float', 'clearing',
  'revenue', 'cap_rebate', 'launch_budget', 'engagement_budget', 'orders_held'));

alter table ledger.transactions drop constraint transactions_kind_check;
alter table ledger.transactions add constraint transactions_kind_check check (kind in (
  'sale_rewards', 'campaign_reward', 'verified_buyer_fee', 'fee', 'collection',
  'payout', 'redemption', 'bill_purchase', 'routing_fee', 'wallet_funding',
  'wallet_refund', 'bonus_release', 'clawback', 'credit_repayment', 'credit_referral',
  'points_expiry', 'migration', 'reversal', 'adjustment', 'check_in',
  'order_settlement', 'order_refund'));

-- The store an order checkout pays, and the refund waiting to go back to the payer.
alter table payments.checkouts add column store_id uuid;
alter table payments.checkouts add constraint checkouts_order_store_check
  check (purpose <> 'order' or (order_id is not null and store_id is not null));
alter table payments.checkouts add column refund_kobo bigint not null default 0;
alter table payments.checkouts add constraint checkouts_refund_check
  check (refund_kobo >= 0 and refund_kobo <= amount_kobo);
alter table payments.checkouts add column refund_partner_ref text;
alter table payments.checkouts add column refund_sent_at timestamptz;
alter table payments.checkouts add constraint checkouts_refund_sent_check
  check ((refund_sent_at is not null) = (refund_partner_ref is not null)
     and (refund_sent_at is null or refund_kobo > 0));
