-- 0019 Identity: one table for both kinds of data request a shopper can make, access and
-- deletion (NDPA), and at most one open request of each kind per person.

alter table identity.deletion_requests
  add column kind text not null default 'deletion' check (kind in ('access', 'deletion'));
comment on table identity.deletion_requests is
  'Data requests by kind: a copy of the person''s data (access) or its deletion. Handled by ops.';
create unique index deletion_requests_open_uq on identity.deletion_requests (user_id, kind)
  where status in ('received', 'in_progress');

alter table identity.consents add constraint consents_policy_version_check
  check (length(policy_version) between 1 and 40);
