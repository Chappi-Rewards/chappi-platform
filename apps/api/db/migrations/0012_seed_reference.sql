-- 0012 Seed data every environment needs
-- Chappi's own ledger accounts, version 1 of every fee schedule from the
-- launch parameters, Nigeria and Lagos as the first areas, and the
-- Chappi Retail supplier record. Values mirror packages/config/params.ts.

-- Chappi revenue accounts, one per revenue line, plus cap rebate and launch budget.
insert into ledger.accounts (owner_type, owner_id, purpose, revenue_line, normal_side)
select 'chappi', null, 'revenue', line, 'credit'
  from unnest(array[
    'rewards_fee', 'order_commission', 'collections', 'bills_airtime', 'restock_routing',
    'catalogue_claim', 'verified_buyer_fee', 'campaign_setup', 'promoted_listings',
    'pro_plan', 'sellout_reports', 'credit_referral', 'supply_margin']) as line
on conflict do nothing;

insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values
  ('chappi', null, 'cap_rebate',    'debit'),
  ('chappi', null, 'launch_budget', 'debit'),
  ('chappi', null, 'clearing',      'debit')
on conflict do nothing;

insert into ledger.accounts (owner_type, owner_id, purpose, normal_side) values
  ('partner', null, 'cash_at_partner', 'debit'),
  ('partner', null, 'partner_float',   'debit')
on conflict do nothing;

-- Fee schedules, version 1 (amounts in kobo, rates in basis points).
insert into ledger.fee_schedules (line, version, rate_bps, flat_kobo, valid_from) values
  ('rewards_fee',        1,   50, null,     '2026-01-01'),  -- 0.5% of rewarded sales
  ('order_commission',   1,  400, null,     '2026-01-01'),  -- 4% of online orders
  ('collections',        1,   20, null,     '2026-01-01'),  -- Chappi keeps 0.2% of value collected
  ('bills_airtime',      1,  100, null,     '2026-01-01'),  -- Chappi keeps 1% of value
  ('restock_routing',    1,  100, null,     '2026-01-01'),  -- 1% of delivered restock orders
  ('catalogue_claim',    1, null, 5000000,  '2026-01-01'),  -- N50,000 per product per year
  ('verified_buyer_fee', 1, null, 8000,     '2026-01-01'),  -- N80 per buyer per campaign per day
  ('campaign_setup',     1, null, 25000000, '2026-01-01'),  -- N250,000 per campaign
  ('pro_plan',           1, null, 500000,   '2026-01-01'),  -- N5,000 a month
  ('sellout_reports',    1, null, 15000000, '2026-01-01'),  -- N150,000 a month per category
  ('credit_referral',    1,  100, null,     '2026-01-01'),  -- 1% of credit disbursed
  ('supply_margin',      1,  600, null,     '2026-01-01')   -- 6% floor
on conflict do nothing;

insert into reference.areas (kind, name, code) values ('country', 'Nigeria', 'NG') on conflict do nothing;
insert into reference.areas (parent_id, kind, name, code)
  select id, 'state', 'Lagos', 'NG-LA' from reference.areas where code = 'NG' on conflict do nothing;
insert into reference.areas (parent_id, kind, name, code)
  select id, 'city', 'Lagos', 'NG-LA-LOS' from reference.areas where code = 'NG-LA' on conflict do nothing;

insert into supply.suppliers (name, kind, status) values ('Chappi Retail', 'chappi_retail', 'onboarding')
on conflict do nothing;
