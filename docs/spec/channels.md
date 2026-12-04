# Channels

Source: platform specification tab: Channels. Copied word for word from the Chappi operating model; change the source document, not this file.

## Channels

| Channel | Used by | Built with | Must do |
| --- | --- | --- | --- |
| Shopper app | Shoppers | React Native with Expo, one TypeScript codebase for iOS and Android (the existing app) | Phone sign-in with code autofill, consent and profile, sale QR scanning, transaction PIN, cached points balance, catalogue search, shopping list, orders, offers, points to airtime and bills |
| Chappi for Business | Merchants, cashiers, Chappi Stores | Android first, React Native with Expo sharing code with the shopper app: expo-sqlite for offline data, expo-camera for barcode scanning, background sync. Kotlin only if the T14 performance test fails on a low-end phone | Runs on Android 8 and later with 2 GB of memory, install under 20 MB, records sales offline and syncs without loss |
| WhatsApp | Merchants, shoppers, support | WhatsApp Business Cloud API | Order alerts with accept and decline buttons, receipts, points balance, support chat |
| USSD | Shoppers and merchants on basic phones | Short code through a USSD aggregator | Points balance, accept an order, confirm a sale code |
| SMS | Everyone | Transactional SMS route registered to bypass do-not-disturb | One-time codes, receipts, payout notices |
| Brand Hub | Brands and agencies | Next.js, React and TypeScript, the Chappi design system components | Campaign builder, wallet, live results, invoices, reports |
| Supplier portal | Distributors | Same web stack | Supplied products, routed orders, dispatch, statements |
| Ops console | Chappi teams | Same web stack | Review queues, case management, store and customer views, reconciliation |

All channels talk to the platform only through the API gateway. No channel holds business rules of its own: prices, fees, caps and eligibility are always decided by the services, so the same sale earns the same points whether it is recorded in the app, on WhatsApp or by USSD.
