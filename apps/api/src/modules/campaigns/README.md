# Campaigns

Brand points-on-purchase campaigns (flows/campaign.md): set-up on claimed products, the FCCPC
certificate, the brand wallet, launch with the setup fee and the comparison group, store
joins, shopper offers, rewards on cleared sales, the bonus hold and results.

## Public interface (`index.ts`)

- `campaigns(deps)` returns the Nest module, the service and two subscribers.
  `riskSubscriber` (on `risk`) rewards a `sale.cleared` and claws back held bonuses on a
  `case.decided` claw-back; `salesSubscriber` (on `verification`) claws back on `sale.reversed`.
- Dependencies: `brandsOf` (Identity), `claims` and `products` (Catalogue: `approvedProducts`,
  `brandName`, `view`), `stores` (Offers: `store`, `storesStocking`), `roleAt`, `saleLines`
  (Verification), `wallets` (the payment partner's `openWalletAccount`) and the Ledger.
- `fundWallet` takes a transfer into a brand's wallet account; Payments hands it every
  callback whose reference starts `wallet:`.
- `settleAll` and `releaseBonuses` are run by the API's worker every minute.
- `rewardTerms` and `pickHoldout` are the pricing and comparison-group rules.

## Routes

| Route | Who | What |
| --- | --- | --- |
| POST /v1/campaigns | brand | A draft; the same `clientCampaignId` returns it (200). Claimed products, Abuja, Kaduna or Kano, at least N120 per expected buyer-day and 60% of spend. |
| GET /v1/campaigns, GET /v1/campaigns/{id} | brand | The brand's campaigns with the forecast, spend and release. |
| POST /v1/campaigns/{id}/certificate | brand | The FCCPC certificate number, on a draft. |
| POST /v1/campaigns/{id}/launch | brand | Needs the certificate and budget plus setup fee free in the wallet. Charges the fee, picks the holdout, schedules or goes live. |
| POST /v1/campaigns/{id}/pause, resume, end | brand | Ending releases what was not spent. |
| GET /v1/campaigns/{id}/results | brand | Totals, by day and by area, withheld under 20 shoppers. |
| GET /v1/brand/wallet | brand | The funding account (opened on first use), free balance and committed budget. |
| GET /v1/stores/{storeId}/campaigns | store staff | Campaigns the store may join or has joined, with its units and bonus. |
| POST /v1/stores/{storeId}/campaigns/{id}/join | store owner | Joins a matched campaign; a held-out store is refused. |
| GET /v1/offers | shoppers | Live campaigns and the stores taking part. |

## Money

All postings go through the Ledger from the brand's `brand_wallet`: setup fee to revenue at
launch, brand-funded points to the shopper, the store's bonus into `merchant_bonus_held`
(released to `merchant_payable` after BONUS_HOLD_DAYS), and the verified-buyer fee once per
shopper per campaign per Lagos day. Per-shopper limits: CAMPAIGN_PRODUCT_SHOPPER_DAILY_UNITS and
_WEEKLY_UNITS. A line the budget cannot pay in full exhausts the campaign.

## Data

Migrations 0007 and 0034: campaigns, products, stores, buyer-days, rewards, brand wallets,
wallet fundings and holdouts. Events on `campaigns.outbox`: `campaign.created`,
`certificate_added`, `launched`, `live`, `paused`, `resumed`, `ended`, `exhausted`,
`store_joined`, `rewarded`, `bonus_released`, `bonus_clawed_back`, `wallet.funded`.
