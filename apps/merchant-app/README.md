# Merchant app

Chappi for Business: the shop owner's Android app (iOS later from the same code), built with
Expo SDK 58 on React Native 0.88. Screens come from the approved design (Merchant app page) and
use the shared components in `packages/mobile-core` and the language packs in `packages/i18n`.

## Run it on a phone

1. From the repository root: `pnpm install`.
2. `pnpm --filter @chappi/merchant-app start`, then scan the QR code it prints with Expo Go on
   an Android phone on the same Wi-Fi.
3. Sign in with `0803 000 0001` (Alhaji Musa Stores) and the code `246810`.

The app runs in mock mode by default: the whole API from `packages/contracts` runs inside the
app, with sample data, so no server is needed. `EXPO_PUBLIC_API_MODE=live` and
`EXPO_PUBLIC_API_URL` point it at a real API. `pnpm --filter @chappi/merchant-app bundle:check`
builds the Android bundle without a phone.

## What it does so far (U01)

- Sign in with the phone number and a 6-digit SMS code.
- Home: today's Chappi sales, sales verified, points given, the next payout, and online orders
  waiting to be accepted.
- Till: pick products from the shop's offers (never past the stock on the shelf), choose how the
  customer paid (cash, POS or transfer) and record the sale.
- The sale's QR, which the customer scans with their Chappi app to earn points. It shows how long
  it stays open (`SALE_QR_EXPIRY_MINUTES`); a customer without the app confirms with a code sent
  to their phone. The sale can also be finished without customer points.
- Products (from Home): the shop's products with price and stock; change either; add from the
  catalogue by name or barcode; send a product the catalogue lacks for review, on sale at once.
  Prices are typed in naira and stored as whole kobo, parsed as text, never as decimals.
- Orders tab: New, Preparing and Ready. Accept before the timer runs out, decline with a reason
  (full refund), mark packed with any items out (refunded), and hand over with the customer's
  six-digit pickup code, which makes it a verified sale with points.
- Restock tab: the distributors that serve the shop and their prices. The first tap on a
  product adds the distributor's minimum order; pay on delivery, or with stock credit when the
  shop has enough left. My orders shows each order's state; when a delivery comes, confirm that
  everything arrived or count what is short, and the shop pays only for what arrived.
- Wallet tab: the next payout and the account it goes to, today's payout itemised line by line,
  brand bonuses on hold, and this month's fees against the cap. From there: past payouts,
  monthly statements with every fee and the cap, the payout account (bank list, 10-digit
  number, the bank confirms the name), and credit: stock credit, growth credit for Partner
  Stores, and progress on each Partner Store rule. Every credit application needs consent.
- Offline sales: with no connection the till still lists the shop's products from the copy on
  the phone. A sale that cannot reach Chappi is saved on the phone (expo-sqlite), with the
  customer's number if given, and sent oldest first at sign-in, after each sale and every
  `SALE_SYNC_RETRY_SECONDS`. The badge above the tabs shows sales waiting. Once a sale is sent,
  the customer gets a code by SMS; entering it gives their points. A sale Chappi refuses moves to
  its own list for support. Past `OFFLINE_UNSYNCED_SALES_MAX_DAYS` the till stops saving offline.
- Bills and airtime (from Wallet): airtime, data, electricity and TV paid from the next
  payout, checked against each biller's number format and limits; electricity shows its token.
- Me (from Home): the owner and shop, shop details (address, payout account, points rate,
  shop ID), credit, language and help, and sign out. The language is kept on the phone and
  saved to the account. Alerts (from Home): new online orders, deliveries to confirm, sales
  waiting to send, brand campaigns to join in one tap, and the last payout.
- Back: every screen that is not a tab has a Back control, and the phone's back button follows
  it; the type of `PARENT` in App.tsx makes each new screen name where Back goes.
- Help (from Me): common answers built from the launch parameters, so fees and times always
  match, and a support chat that opens a ticket and adds to it.
- In mock mode two sample orders are placed as the sample shopper after sign-in, so the Orders
  tab has work in it, and a restock order goes to each distributor, with the sample distributor
  confirming its own, so there is a delivery to confirm (`src/demo.ts`). With a real API this does not run.

## Code

- `src/session.ts`, `src/till.ts`, `src/products.ts`, `src/orders.ts`, `src/restock.ts`, `src/wallet.ts`, `src/sync.ts`, `src/bills.ts`, `src/support.ts`, `src/alerts.ts` and `src/money.ts` hold the logic and are tested against the in-app API
  (`src/merchant.test.tsx`); screens in `src/screens` only show it.
- Every write carries an Idempotency-Key; a sale's key is its `clientSaleId`, so a retry is
  recorded once. IDs come from expo-crypto on the phone.
- Every word on screen comes from the language packs (`merchant.*` keys). Hausa keys are present
  and empty until translated, so English shows meanwhile.
