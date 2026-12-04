# From the current app

Source: platform specification tab: From the current app. Copied word for word from the Chappi operating model; change the source document, not this file.

## From the current app

A working shopper app already exists: React Native with Expo, phone sign-in, a points balance and history, merchant QR verification, a shopping list, a store list, a redemption preview, notifications, and branded splash and completion moments, on a Postgres backend with tests. It is the starting point for the shopper app, not a separate product. Each part is kept, changed or retired as follows.

**Kept as built**

- React Native with Expo, now the stack for both the shopper and merchant apps.
- Phone sign-in, sessions in secure storage, rate limits, loading and error states, and the existing tests.
- Sale verification by QR: single-use, 15-minute expiry, refund reversal. It becomes the main way an in-store sale is verified.
- The in-app notification centre, the five-tab navigation with the raised Scan button, the splash, the Lottie completion moments and reduced-motion support.
- The Redeem screen layout for airtime, data and electricity.

**Kept and changed**

- **Sale QR.** It must point to a full sale record with its product lines, created in Chappi for Business, not just an amount. Lines are what campaigns, stock and fraud checks read.
- **Shopping list.** Rebuilt on the master catalogue and store offers, so each item shows nearby prices and stock, and the list can be sent to a store as a pickup order. Brands see list additions for their products in aggregate.
- **Stores tab.** Adds location, distance, opening hours, live stock and pickup settings from Offers and stock.
- **Points history.** Shows who funded each point and when it expires.
- **Redeem.** Connected to the bills partner, approved with a transaction PIN or fingerprint, with receipts and history.
- **Profile.** Adds name, home area, consent settings, PIN management and account deletion. The greeting uses the shopper's name.
- **Missions.** Hidden until the first pilot campaign is live, then filled from the Campaigns service.
- **Backend.** The sign-in, session and QR code moves into the Identity and Verification modules of the new API, if it is TypeScript, or is ported into them if not. Its points table is replaced by the double-entry ledger.

**Retired**

- **Daily check-in points.** They are unfunded, which breaks rule 5. No new check-in points are issued. The streak design returns as a purchase streak, paid for through the repeat-purchase campaign type.
- **The earn and spend rates.** "₦10 earns 1 point" and "10 points = ₦1" are replaced by 1 point = ₦1 and each merchant's own points rate.
- **The central name-and-price product list**, replaced by the master catalogue.
- **Development sign-in**, removed before any public build.
- **Placeholder Privacy, Terms, Security and Support screens**, replaced by documents from counsel and a working support channel.
- **QR codes issued from merchant credentials outside an app**, replaced by sale QR codes from Chappi for Business only.

**Moving existing balances.** Every existing balance, including check-in points, is converted at 10 old points to 1 point, so its naira value does not change. The converted points are posted to the ledger as opening entries funded from the Chappi launch budget, expire 12 months after conversion, and are announced to each shopper once, in plain words, before the change.
