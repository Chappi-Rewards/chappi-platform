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

## What it does so far (U05-1)

- Sign-in by phone code for distributor staff; their supplier comes from their profile.
- Orders: new, confirmed and disputed restock orders from the shops on the routes; an order
  with its lines, the routing fee (`RESTOCK_ROUTING_FEE_BPS`) and what the distributor
  receives; confirm into a delivery window (two a day, from tomorrow, Lagos time) or decline
  with a reason the shop sees.

## Code

- `src/session.ts` and `src/orders.ts` hold the logic, tested in `src/portal.test.tsx` against
  the in-page API. Pages in `app/` are thin; screens are in `src/`.
- Built like the ops console: `next.config.mjs` maps the shared packages' .js and .mjs imports,
  and `mts-loader.cjs` compiles .mts. Type-checked with its own `tsconfig.json`.
