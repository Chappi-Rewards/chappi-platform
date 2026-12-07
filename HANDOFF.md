# Handoff

## What changed
- U01-4a: offline sales in the merchant app. U01-4 is split: 4a offline, 4b bills and help,
  4c me, shop, language and alerts.
- Till.offers falls back to a copy of the shop's offers kept on the phone; Till.record returns
  'offline' when Chappi cannot be reached, and saveOffline keeps the sale with its own ID.
- SalesSync sends saved sales oldest first, with recordedAt; a refused sale moves to its own
  list; after sending, the customer's verification code goes out and the cashier enters it.
- Screens: no connection (save on this phone), saved offline, sales sent, enter the code. The
  SyncBadge shows above the tabs whenever sales wait or the phone is offline.
- New dependency expo-sqlite (~58.0.18, Expo SDK 58) for the on-phone store; new parameter
  SALE_SYNC_RETRY_SECONDS (30). Both recorded in DECISIONS.md.

## Decisions
- Online state is learned from requests: any failed send marks offline, any answer online.
  No network-status package was added.

## Open issues
- Not yet run on a physical phone by the project owner; please try it in Expo Go.

## Next task
- U01-4b: bills and airtime from the payout, help (common answers, support chat by ticket).
