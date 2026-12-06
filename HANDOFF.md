# Handoff

## What changed
- U00-4j: the distributor portal's own data in the contract and mock, following the U05 prompt
  and the distributor rules in docs/spec/model.md.
- Profile: stores served, orders delivered, value delivered, fill rate, disputes and routing fees,
  the same figures a brand's supply chain view shows about this distributor.
- Shops served: orders, value delivered, last delivery and sell-through per product (units
  delivered against verified units sold since).
- Settlements: each delivered order, who paid (the store, or Sterling Bank for stock credit), the
  1% routing fee and the net, paid the next day.
- Price list: map a live catalogue product and set its price and minimum order.
- Campaigns on products it carries in its territory, with the shops of its own that joined.
- Reps: shops each brought onto Chappi and the activation bonus on those that made a sale.
- params.ts gains SHOP_ACTIVATION_BONUS_KOBO (₦5,000), from the distributor rules, with a test.

## Decisions
- Delivery jobs (Chappi Retail and online-order deliveries on distributor routes) come with the
  Delivery service in Phase 2 (BACKLOG). Distributor team roles come with the ops and identity
  slice.

## Open issues
- None new.

## Next task
- Review U00-4j; then U00-4k ops: fraud cases, payout approvals, merchants, shoppers, support,
  field and cities.
