# Supplier portal

The distributor portal: a Next.js 16 app (React 19, TypeScript), laid out for a phone first, as
distributors use it on the road. It uses the web components in `packages/ui` and the language
packs (`dist.*` keys). Screens come from the approved design (Distributor portal page).

## Run it

1. From the repository root: `pnpm install`.
2. `pnpm --filter @chappi/supplier-portal dev`, then open http://localhost:3200.
3. Sign in with `0803 000 0003` (Ibrahim Sani, Northern Star Distribution) and the code `246810`.

Mock mode is the default: the whole API runs in the page with sample data.
`NEXT_PUBLIC_API_MODE=live` and `NEXT_PUBLIC_API_URL` point it at a real API.

## What it does (T27)

Five tabs, as in the design: Orders, Deliveries, Money, Shops and More.

- Sign-in by phone code for distributor staff; their supplier comes from their profile.
- Orders: new, confirmed, disputed and delivered restock orders; an order with its lines, the
  routing fee (`RESTOCK_ROUTING_FEE_BPS`) and what the distributor receives; confirm into a
  delivery window (two a day, from tomorrow, Lagos time), decline with a reason the shop sees,
  and send a confirmed order out.
- Deliveries: confirmed orders to send out and orders on the way, by delivery window.
- Money: paid this week, each pay day with its breakdown (order value, fee, paid by shops and
  by bank stock credit, net), and a monthly statement.
- Shops: the shops on the routes, each with what it sold of the distributor's lines, and
  demand by product and area with sell-through.
- More: the price list (add a catalogue product, set a price and minimum order), brand offers
  in the territory, reps and their activation bonuses (`SHOP_ACTIVATION_BONUS_KOBO`), and the
  scorecard brands see.

## Code

- `src/session.ts`, `src/orders.ts`, `src/desk.ts` and `src/figures.ts` hold the logic, tested in
  `src/portal.test.tsx` and `src/desk.test.tsx` against the in-page API. Pages in `app/` are thin; screens are in `src/`.
  Item pages take `?id=` so the portal exports as a static site (`output: 'export'`).
- Built like the ops console: `next.config.mjs` maps the shared packages' .js and .mjs imports,
  and `mts-loader.cjs` compiles .mts. Type-checked with its own `tsconfig.json`.
