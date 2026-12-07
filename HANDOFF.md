# Handoff

## What changed
- U03-4: payout runs and the audit log in the ops console. No contract changes.
- Finance (approve_payout_runs): each run's shops, total and held amount; approve, and see how
  many approvals are left; one person cannot approve the same run twice.
- Audit log (read_audit_log, admins): every action with who, what, on what and the detail.
- New param PAYOUT_RUN_APPROVALS (2), used by the mock and the console.

## Decisions
- The design's finance figures beyond payout runs (cash against plan, revenue) belong to the
  company dashboard, U07.

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U03-5: catalogue review and campaigns.
