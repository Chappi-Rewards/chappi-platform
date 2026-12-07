# Handoff

## What changed
- U03-3: fraud cases in the ops console. No contract changes.
- Cases by status with flags, money held and clawed back; a case's flags and decisions.
- Hold payouts at once with a reason (hold_and_claw_back); release or claw back is asked for
  and approved or rejected by a second person (decide_fraud_actions), never the asker.
- Fraud shows in the menu for the fraud, finance and admin roles.

## Decisions
- People in decisions show by user ID until the API gives names (BACKLOG.md).

## Open issues
- A page reload signs the person out (session in memory until Keycloak).

## Next task
- U03-4: finance (payout runs and their two-person approval) and the audit log.
