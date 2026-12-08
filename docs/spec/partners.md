# Partners

Source: platform specification tab: Partner integrations; Partner register tab. Copied word for word from the Chappi operating model; change the source document, not this file.

## Partner integrations

Each partner is reached through one adapter inside the service that owns the relationship. The adapter translates Chappi's records to the partner's API, so changing a partner means replacing one adapter, never the services around it. Every partner call carries a unique reference, every partner callback is signed and checked, and every day's activity is reconciled against the partner's own file.

| Partner | Adapter in | Chappi sends | Chappi receives | Reconciled |
| --- | --- | --- | --- | --- |
| Payrep (licensed microfinance bank), shop accounts and terminals | Payments | Merchant onboarding data, shop account creation, one-time accounts for transfer-paid sales, shop payout runs, sale totals to linked Payrep terminals | Transfer notices, terminal results, payout confirmations, daily settlement file | Daily, ledger against settlement file; breaks cleared within one working day |
| Sterling Bank on Peerless SeaBaas, wallet and financial partner | Payments | Campaign wallet and points-cash instructions, card checkouts, transfers to shop accounts at Payrep, bills float top-ups | Transfer notices, card results, transfer confirmations, daily settlement file | Daily, ledger against settlement file; breaks cleared within one working day |
| POS terminal providers, Moniepoint first (push-payment integration), others as they open their systems | Payments | Sale total and Chappi sale reference to the merchant's own terminal, using the link the merchant switched on in their Moniepoint account | Amount paid, payment method and terminal reference for each sale | Per sale, amount paid against the sale total. The money settles to the merchant at their terminal provider, not through Chappi. |
| Bills and airtime aggregator | Bills and airtime | Purchase requests with reference, float top-ups | Purchase results, float balance | Daily, purchases against aggregator statement |
| Finance partner | Credit rail | Consented sales history, payout deduction confirmations | Credit decisions, disbursements, repayment schedules | Weekly, repayments deducted against schedule |
| Delivery partners | Orders | Pickup and drop-off points, package details, handover code | Rider assigned, status updates, proof of delivery | Weekly, completed jobs against invoices |
| SMS, USSD and WhatsApp providers | Notifications | Messages, codes, USSD menus | Delivery receipts, replies, button taps | Monthly, sent against billed |
| GS1 Nigeria | Catalogue | Barcode lookups | Registered product data | On each lookup |
| Distributors | Supply routing | Routed restock orders | Acceptance, dispatch, delivery | Each order, on merchant confirmation |

Partner failures never stop a sale. If the payment partner is slow, the sale is verified and the money movement queues. If SMS fails, the code goes by push or WhatsApp. If the bills aggregator fails, the purchase is refunded to the shopper within one minute.

## Partner register

Every third party the operating model depends on, what each one does in the model, who Chappi approaches first and who it falls back to. A first choice is the partner Chappi opens contract talks with; it becomes the partner only when the contract is signed and its sandbox passes the matching build task. Every money and messaging partner has a fallback, because the adapter rule in the platform specification means switching costs one adapter, not a rebuild.

### Money

| Role | First choice | Fallback | What they do in the model | Needed by |
| --- | --- | --- | --- | --- |
| Core banking technology | [Peerless, SeaBaas](https://bepeerless.co/product/seabaas) | None: the bank partner runs it | The core banking system at Sterling Bank: campaign wallets, the cash behind points, the bills float, Chappi's own accounts and merchant credit sit on SeaBaas. Shop accounts sit at Payrep. Peerless is the technology partner; it holds no licence and moves no money itself. Chappi's own ledger stays the record of points, fees and bonuses, and reconciles to SeaBaas every day. | T11, live at launch |
| Shop accounts and collections (licensed microfinance bank) | Payrep, on a national microfinance licence | Sterling Bank, which can open shop accounts on SeaBaas | A dedicated account for every shop, one-time accounts that match a transfer to a single sale, incoming transfers to shops, next-day payouts to each shop's own bank account, and the link to Payrep terminals. Fees a shop owes Chappi and points spent at the shop settle between the shop's Payrep account and Chappi's account at Sterling once a day. Payrep sees shop collections only; campaign, points and Chappi money stays at Sterling. | T11 at launch |
| Wallet and financial partner (licensed bank) | [Sterling Bank, on SeaBaas](https://sterling.ng/seabaas/) | The Alternative Bank, also on SeaBaas | Holds the money that must sit at a commercial bank: brand campaign wallets, the ring-fenced cash behind points, the bills float and Chappi's own accounts. Takes card payments for orders. Also lends: merchant credit from Chappi sales history, and trade finance for Chappi Retail stock. Both banks run SeaBaas, so a switch changes the contract, not the integration. | T11 at launch, T29 for credit, T31 for trade finance |
| Bills and airtime aggregator | [VTpass](https://vtpass.com/) | [Interswitch Quickteller](https://docs.interswitchgroup.com/docs/value-added-services), or the bank partner's bills service | Airtime, data, electricity and TV sold at the till, and points converted to airtime. Pays Chappi and the merchant a commission per sale. The float is funded from Chappi's account at the bank partner. | T13, live at launch |
| Backup lenders | [Salad Africa](https://businessday.ng/companies/article/firms-partner-to-launch-first-of-its-kind-sme-financing-program-in-nigeria/) for merchant credit | [Zedvance](https://businessday.ng/?p=1099534) for Chappi Retail trade finance | Used only for credit Sterling declines or caps. Same rules as Sterling: lending from Chappi sales history, repayments from payouts, 1% referral fee to Chappi, nothing on Chappi's balance sheet. | Phase 2 and 3, if needed |
| Corporate bank | The bank partner (Sterling Bank) | A second bank, for resilience | Chappi's operating accounts, payroll, the account Chappi's revenue settles into. Holding it at the same bank partner keeps settlement inside one bank. | Before T11 |
| POS terminal integrations | Payrep, for its own terminals, and Moniepoint, through its push-payment integration for terminals merchants already have | None needed: a merchant without a linked terminal sells exactly as before. OPay, PalmPay and bank terminals are added when they offer an integration. | Chappi for Business sends the sale total to the merchant's own terminal and receives the amount and method paid, so the sale is payment-confirmed. The merchant switches the link on from their own account. Money settles to the merchant at the terminal provider; Chappi holds none of it. No provider is exclusive. No POS company that sells merchant sales software becomes a money partner, because it would receive Chappi's sale and catalogue data. Payrep holds shop accounts as a licensed microfinance bank, on a contract that limits its use of Chappi data to running those accounts and confirms it sells no competing sales or rewards software. Running Chappi for Business on Moniepoint's own Android terminal is a later pilot, not a dependency. | T11 adapter, T16 in the till |

### Supply

| Role | First choice | Fallback | What they do in the model | Needed by |
| --- | --- | --- | --- | --- |
| Launch distributors | One brand-appointed key distributor per launch category (dairy, noodles, beverages, personal care) serving the pilot neighbourhoods | A second distributor per category, or a major wholesaler in the nearest market | Receive routed restock orders, deliver to merchants, are paid through the payment partner, pay Chappi 1% of delivered orders. Chosen with the pilot brands, since each brand appoints its own distributors by territory. | T21, live at launch |
| Manufacturers (direct supply) | The manufacturers of the first supplied categories | Their first-tier distributors | Direct supply agreements with credit of at least 21 days, one of the four switch-on conditions for Chappi Retail. | T31, Phase 3 |
| GS1 Nigeria | [GS1 Nigeria](https://gs1nigeriaweb.azurewebsites.net/?p=3062) | None | Barcode registry that seeds and checks the master catalogue. Chappi takes a membership and uses its product data. | T05 |

### Delivery

| Role | First choice | Fallback | What they do in the model | Needed by |
| --- | --- | --- | --- | --- |
| Same-day delivery in the city | [Dellyman](https://businessday.ng/news/article/temu-taps-lagos-startup-dellyman-to-boost-nigerian-deliveries/) | [Fez Delivery](https://techcrunch.com/?p=2519855), and [Bolt Send](https://allafrica.com/stories/202610230129.html) for single runs | Collect orders from merchants and deliver to shoppers with a handover code; paid per completed delivery, the fee passed to the shopper at cost. | T24, Phase 2 |
| Interstate freight | GIG Logistics | A second haulage partner | Moves Chappi Retail stock between cities once supply runs in more than one city. | Phase 3 |

Kwik Delivery is not on the list: its Dutch parent company was [declared bankrupt in May 2025](https://techcabal.com/?p=159048). Its Nigerian business says it is still trading, but Chappi does not build on a partner under that risk.

### Messaging and identity

| Role | First choice | Fallback | What they do in the model | Needed by |
| --- | --- | --- | --- | --- |
| SMS for codes and receipts | [Termii](https://termii.com/developers), on the do-not-disturb route | [Africa's Talking](https://help.africastalking.com/en/articles/2241664-does-africa-s-talking-support-sending-of-sms-to-dnd-numbers-in-nigeria) | Sends one-time codes, receipts and payout notices to every network, including numbers on the NCC do-not-disturb list, under a registered sender ID. | T07 |
| USSD short code | Africa's Talking | Termii | Points balance, order acceptance and sale codes on basic phones. | T30, Phase 2 |
| WhatsApp | Meta WhatsApp Business Cloud API, direct | 360dialog as business solution provider | Merchant order alerts with buttons, receipts, support chat, distributor order links. | T07, T21 |
| App notifications | Firebase Cloud Messaging and Apple Push Notification service | SMS fallback | Push messages to the shopper and merchant apps. | T07 |
| Identity checks (KYC and KYB) | [Dojah](https://dojah.io/blog/best-identity-verification-api-africa-2026) | [Youverify](https://youverify.co/en/blogs/identity-verification-api), or Smile ID | Checks BVN and NIN for merchants, staff and distributor owners, and company records for brands and distributors, beyond what the payment partner checks for its own accounts. | T03, T15 |

### Platform and tooling

| Role | First choice | What they do in the model |
| --- | --- | --- |
| Cloud hosting | Nobus Cloud, Lagos (data stays in Nigeria for the CBN rule from 1 January 2027) | Runs every service, database and file store. |
| Maps and geocoding | Google Maps Platform | Store pins, shopper location, delivery addresses. |
| Analytics database | ClickHouse, self-run on Nobus Cloud | Brand Hub results and sell-out reports. |
| Code, CI and CD | GitHub | Repository, pull requests, build and deploy pipelines. |
| Monitoring | Grafana stack self-run on Nobus Cloud; Sentry with personal data stripped | Service levels, logs, traces, app crash reports. |
| App distribution | Google Play and the Apple App Store, under Chappi Retail Limited's organisation accounts (D-U-N-S verified); builds and signing through Expo EAS in a Chappi organisation | Shopper and merchant app releases, as store.chappi.app for shoppers. Apply for the D-U-N-S number first: it can take up to 30 days. |
| Support desk | Freshdesk, with its WhatsApp channel | One inbox for shopper, merchant and brand support. |
| Accounting system | Zoho Books | Receives ledger exports, invoices and revenue by line. |

Keycloak, Unleash and OpenSearch run on Chappi's own infrastructure from open-source software, so they need no vendor contract.

### Legal, compliance and assurance

| Role | First choice | What they do in the model | Needed by |
| --- | --- | --- | --- |
| Corporate counsel | An Abuja commercial law firm | Partner contracts, merchant and brand terms, FCCPC campaign registrations, Chappi Stores leases. | Before T11 |
| Data Protection Compliance Organisation | A DPCO licensed by the NDPC, such as [Templars](https://www.templars-law.com/app/uploads/2026/01/Client-Alert-Data-Protection-Compliance-in-Nigeria.pdf) | NDPC registration, the transfer basis for data hosted outside Nigeria, and the annual compliance audit return that [data controllers of major importance file through a licensed DPCO](https://www.mondaq.com/nigeria/data-protection/1736914/data-protection-compliance-in-nigeria-audit-return-obligations-for-2026). | Before launch |
| Penetration testing | An independent security firm | Test before launch and every six months. | T23 |
| External auditor and tax adviser | An audit firm with fintech clients | Annual accounts, VAT on fees, revenue recognition for points and campaign wallets. | Year 1 |
| Insurer | A licensed insurer | Cyber, crime, professional and public liability cover; Chappi Stores property and stock. | Before launch |

### Field and merchant kit

| Role | First choice | What they do in the model | Needed by |
| --- | --- | --- | --- |
| Print and signage | An Abuja print house, with local printers in Kaduna and Kano | Till QR stands, shelf strips, door stickers, Chappi Stores signage, from the brand templates. | Before the 50-merchant pilot |
| Merchant devices (optional) | A phone financing partner | Low-cost Android phones on instalments for merchants without a suitable phone, repaid from payouts. | Phase 2 |

### Customers, not suppliers

Brands are customers of Chappi, not suppliers to it, so they are not in this register. The pilot needs 2 to 3 brands in dairy, noodles, beverages and personal care, and the first distributors are chosen with them.
