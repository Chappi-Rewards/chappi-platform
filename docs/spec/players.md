# Players

Source: platform specification tab: Every player. Copied word for word from the Chappi operating model; change the source document, not this file.

## Every player

Each player is defined by how they actually work, the functions the platform must give them, and the service level that keeps them using it. A function listed here is a build requirement; a service level is a monitored target with an alert when it is missed.

### Shopper

**How they operate.** Buys daily in small baskets, mostly cash or bank transfer, at shops within walking distance. Often shares a phone, has limited data and does not want another password.

**Functions.** Sign up with a phone number and a one-time code, give a name and home area, and consent to data use once. Earn points by scanning the sale QR on the merchant's screen, or, without the app, by giving the number at the till and reading back a code. Set a 4-digit transaction PIN, or use fingerprint, to approve redemptions and payments with points. Build a shopping list from the catalogue, see which nearby store can fill it and at what price, and send it to that store as a pickup order. See points balance, history and expiry. Search the catalogue and see which nearby stores have a product in stock and at what price. Place pickup and delivery orders and pay by transfer or card through the payment partner. Spend points at any Chappi store, or convert them to airtime and data. See and join brand offers. Buy bills and airtime at the shop. Manage consent for data use and delete the account.

**Satisfied when.** Points land within 10 seconds of a verified sale. The one-time code arrives within 10 seconds on any network. Search answers within 1 second. An order is accepted within 10 minutes or cancelled at no cost. Points can be spent the same day they are earned.

### Merchant (owner)

**How they operate.** Runs a provisions shop, pharmacy, bukka or beauty store, often alone or with one or two helpers, on a low-cost Android phone with patchy data. Restocks by visiting a market or waiting for a distributor van. Worries daily about sales, stock and cash.

**Functions.** Open a shop in under an hour: verify phone and BVN-linked bank account through the payment partner, pick a shop type, load the starter list of 200 products and set prices. Add products by scanning barcodes or photographing unbarcoded goods. Set price and stock, mark items out of stock. Record sales at the till and show a sale QR for the shopper to scan, or enter the shopper's phone number when they do not have the app. See demand from shoppers' lists for the products they stock. Accept, prepare and hand over pickup and delivery orders. Take payment by transfer to the shop's dedicated account. Sell bills and airtime. Reorder stock from the partner distributor in one tap from a low-stock alert. Join brand campaigns and see bonuses earned. See customers, repeat rates and send points offers to lapsed customers. See a daily and monthly statement of sales, fees, bonuses and payouts. Add staff with limited roles. Apply for credit through the finance partner.

**Satisfied when.** Payouts arrive the next day, every day of the week including weekends and public holidays, without fail. Every fee is shown before it is charged and the monthly total stays within the 2.5% cap. The app works offline and syncs without losing a sale. Support answers on WhatsApp within 15 minutes during trading hours.

### Cashier and shop staff

**How they operate.** Serves a queue, has seconds per customer, may not own the phone and may not be trusted with money settings.

**Functions.** Log in with a staff PIN on the shop's device. Scan products and show the sale QR, or enter the shopper's number and confirm the code. Accept orders and mark them ready. No access to payouts, prices, bank details or reports unless the owner grants it.

**Satisfied when.** A verified sale takes under 20 seconds from first scan to confirmation.

### Chappi Store team

**How they operate.** Runs owned stores to Chappi's standard as a separate business unit.

**Functions.** Everything a merchant has, plus multi-store management, shift handover, cash reconciliation, shrinkage tracking and a four-wall profit and loss per store. No access to network data beyond what a Pro merchant sees.

**Satisfied when.** Daily store close reconciles cash, stock and sales to within 0.5%.

### Brand

**How they operate.** Trade marketing and sales teams that plan promotions by quarter, report to finance on spend and want proof of what sold where. Often work through agencies.

**Functions.** Sign in with company accounts and assign roles (admin, campaign manager, finance, agency). Claim products in the catalogue by barcode and manage official images and descriptions. See which stores list each product and at what prices: by name where the merchant has joined the brand's campaign or agreed to share, otherwise as area totals. Build a campaign: products, type, rewards, areas, dates, budget, with a forecast of eligible stores and buyers. Upload the FCCPC certificate. Prefund and top up the wallet by bank transfer. Pause, extend and move budget between areas. See verified units and buyers by day, store and area, new against repeat buyers, cost per verified buyer and the fraud flag rate. Download invoices and results. Subscribe to monthly sell-out reports, or to the supply chain view: distributor territories (stock delivered against stock sold, days of cover, stock-outs, delivery time), agency display checks, and the brand's own sales rep territories.

**Satisfied when.** Results update within 5 minutes of each verified sale. Every naira spent is traceable to a verified buyer, a store and a day. Invoices match wallet movements exactly.

### Distributor

**How they operate.** Holds stock for one or more brands, sells to shops through van routes and sales reps, gives selective credit and fights to reach shops outside its routes.

**Functions.** List the catalogue products it supplies, with prices and areas served. Receive routed restock orders from merchants, accept or decline, and set a delivery window. Mark dispatch and delivery; delivery is confirmed by the merchant in the app. See demand by product and area to plan routes. Receive payment through the payment partner. See the 1% routing fee on each statement.

**Satisfied when.** Orders arrive with a confirmed shop location and payment status. Payment for delivered orders lands within one day, any day of the week. The routing fee is charged only on delivered orders.

### Chappi operations

**Catalogue team.** Reviews new products within 24 hours, merges duplicates, links unbarcoded items to records and approves brand content. Needs a review queue, duplicate detection, the GS1 lookup and an audit trail.

**Field team.** Onboards merchants, runs the 2% random audit and checks display campaigns. Needs a route list, store check forms with photos and location, and flagged-store queues.

**Risk team.** Reviews fraud flags, holds and releases merchant bonuses, applies clawbacks and suspensions. Needs case management with each store's full claim history.

**Finance team.** Reconciles the ledger to the payment partner every day, issues invoices and statements, and reports revenue by line. Needs reconciliation reports, a fee engine with versioned price lists, and exports to the accounting system.

**Support team.** Answers shoppers and merchants on WhatsApp, phone and in-app chat. Needs a single view of a customer or store with sales, orders, points and payouts, and the power to reverse within set limits.

**Satisfied when.** Every action is permissioned by role and logged, and no task needs a database query.

### Partners

**Shop account partner.** Payrep, a licensed microfinance bank, holds each shop's account, matches transfers to sales, pays each shop out the next day and links its own terminals. It needs merchant onboarding data for its own KYC and gives daily settlement files. Satisfied by clean, idempotent instructions and same-day reconciliation.

**Bank partner.** Sterling Bank, running Peerless SeaBaas as its core banking system, is the wallet and financial partner. It holds the campaign wallets, the cash behind points, the bills float and Chappi's own accounts, and lends to merchants and Chappi Retail. It needs merchant onboarding data for its own KYC, signed instructions for collections and payouts, and gives daily settlement files from SeaBaas. Satisfied by clean, idempotent instructions and same-day reconciliation.

**Bills and airtime aggregator.** Needs purchase requests with a unique reference and a prefunded float. Satisfied by accurate references and timely float top-ups.

**Finance partner.** Sterling Bank, the same bank that holds the wallets, so credit decisions and disbursement happen inside one bank. Repayments are deducted from each shop's payout at Payrep and sent to Sterling the same day. Needs consented sales history and repayment collection through merchant payouts. Salad Africa and Zedvance are backup lenders for credit Sterling declines. Satisfied by data quality and on-time repayment deductions.

**Delivery partners.** Need pickup and drop-off locations, package details and a handover code. Satisfied by ready-on-arrival orders and payment per completed delivery.

### Regulators

**FCCPC.** Every campaign registered before launch, with its terms, rewards paid and complaints on record and exportable on request.

**Nigeria Data Protection Commission.** Consent records, data access and deletion requests handled within the statutory window, and a record of processing activities.
