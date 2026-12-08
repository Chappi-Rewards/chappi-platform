# Current backend map

Written in T02A. Source: Chappi-Rewards/mobile-app, branch `copilot/chappi-mvp-foundation`,
commit `86d90cb` (2026-12-01), folder `chappi-backend`. It is plain JavaScript on Node with the
`pg` driver, so it is ported into the new API, not moved (DECISIONS.md, T02A). It stays in its
own repository as the reference; this file says where each part goes.

## Endpoints

| Current | Goes to | Task | Notes |
| --- | --- | --- | --- |
| `POST /auth/request-code` | Identity, sign-in | T03 | Code valid 10 minutes, one request per 60 seconds per phone. |
| `POST /auth/verify-code` | Identity, sign-in | T03 | Five wrong tries end the code. Session 30 days. |
| `POST /auth/logout` | Identity, sessions | T03 | |
| `GET /account` | Identity profile and Ledger balance | T03, T04 | Points come from the ledger, not a column. |
| `GET /history` | Ledger, account history | T04 | Adds funder and expiry per entry. |
| `POST /checkins` | Retired | none | Unfunded. Flag `checkInEarning` hides it in the app. |
| `POST /merchant/purchases` | Retired | none | Sale QR codes come only from Chappi for Business. |
| `POST /purchases/claim` | Verification, sale QR claim | T08 | Single use, 15-minute expiry; now points to a sale with lines. |
| `GET /stores` | Offers and stock, store list | T06 | Adds location, hours, stock, pickup. |
| `GET /products` | Catalogue | T05 | Replaced by the master catalogue. |
| `GET`/`POST /shopping-list...` | Shopping list on catalogue and offers | T20 | Rebuilt. |
| `GET /notifications`, `POST /notifications/read` | Notifications, in-app centre | T07 | |
| `GET /health` | API health | T02 | Exists. |

## Tables

| Current table | Goes to | Notes |
| --- | --- | --- |
| `users` (phone) | `identity` users | Matched by phone number in E.164. |
| `verification_codes`, `sessions` | Not migrated | Shoppers sign in again in the new app. |
| `ledger_entries` (`half_points`) | Opening entries in the ledger (T10A) | Stored as half points: old points = `half_points / 2`. |
| `checkins` | Not migrated | Their points are already in `ledger_entries`. |
| `merchants`, `purchases`, `purchase_qr_tokens` | Not migrated | Kept in the export for audit only. |
| `products`, `shopping_list_items` | Not migrated | Lists are rebuilt on the catalogue. |
| `notifications` | Not migrated | |

## Balance conversion (T10A)

New points per shopper = old points / `OLD_POINTS_PER_NEW_POINT`, rounded as
`OLD_POINTS_ROUNDING` (packages/config/params.ts). From the stored column that is
`half_points / (2 * OLD_POINTS_PER_NEW_POINT)`, rounded up. Opening entries are funded from the
launch budget and expire after `POINT_EXPIRY_MONTHS`.

## Not in this backend

The spec lists refund reversal of sale QR codes, Lottie completion moments, reduced-motion
support and app tests as built. This branch has none of them; they are built new in T08 and T20.
The database export (handover item) is still needed for T10A.
