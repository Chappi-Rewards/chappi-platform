-- 0035 Store payouts (merchant money)
-- A day's run waits for PAYOUT_RUN_APPROVALS different finance approvers before it goes to the
-- bank. Money held by open fraud cases stays out of the run. A payout account keeps the bank's
-- name and the last four digits beside the encrypted number, for display.

create table payments.payout_run_approvals (
  run_id      uuid not null references payments.payout_runs (id),
  approved_by uuid not null,                     -- identity.users(id)
  approved_at timestamptz not null default now(),
  primary key (run_id, approved_by)
);
create trigger payout_run_approvals_append_only before update or delete on payments.payout_run_approvals
  for each row execute function platform.forbid_change();

alter table payments.payout_runs add column held_kobo bigint not null default 0;
alter table payments.payout_runs add constraint payout_runs_held_check check (held_kobo >= 0);

alter table payments.payout_lines add column paid_at timestamptz;
alter table payments.payout_lines add constraint payout_lines_paid_check
  check ((status = 'settled') = (paid_at is not null));

alter table payments.payout_accounts add column bank_name text;
alter table payments.payout_accounts add column account_last4 text;
alter table payments.payout_accounts add constraint payout_accounts_last4_check
  check (account_last4 is null or account_last4 ~ '^[0-9]{4}$');
