# Ops console

The operations console for Chappi's support, fraud, finance and admin teams: a Next.js 16 app
(React 19, TypeScript) using the web components in `packages/ui` and the language packs
(`ops.*` keys). Screens come from the approved design (Ops console page).

## Run it

1. From the repository root: `pnpm install`.
2. `pnpm --filter @chappi/ops-console dev`, then open http://localhost:3100.
3. Sign in with `0803 000 0011` (support), `0803 000 0012` (fraud), `0803 000 0013` (finance) or
   `0803 000 0014` (admin), and the code `246810`.

Mock mode is the default: the whole API runs in the page with sample data.
`NEXT_PUBLIC_API_MODE=live` and `NEXT_PUBLIC_API_URL` point it at a real API.
`pnpm --filter @chappi/ops-console build` makes the production build.

## What it does so far (U03)

- Sign-in by phone code for people with an ops role; their roles' actions, read from the ops
  settings, decide which sections show.
- Merchants: search by name, phone or shop ID; a profile with the month's sales, fees against the
  cap and credit owed, details, open cases and notes; the fraud team suspends or reinstates a
  shop with a reason.
- Shoppers: found by full phone number only; points history; open data requests completed with
  a note.
- Catalogue: products shops added, waiting for review; approve as new, merge into a live
  product with the same barcode or brand, or reject with a reason the shop sees.
- Fraud: cases by status with their flags and the money held; a payout hold is placed at once
  with a reason; releasing it or clawing money back is asked for and then approved or rejected
  by a second person, never the one who asked. Every decision shows who asked and who approved.
- Finance: the daily payout runs with shops, total and what open fraud cases hold back; a run
  goes to the bank after `PAYOUT_RUN_APPROVALS` different people approve it.
- Audit log (admins): every console action, who did it, on what, and why.
- Field (every ops role): each city's month (visits, onboarded, activated, audits), its agents
  and its hubs' kit against reorder levels; an agent's month, and ride-alongs booked by
  admins.
- Cities (every ops role): launch month, status, distributors signed, team and checklist
  progress; each city's checklist, ticked off by admins with how it was done.
- Settings (every ops role): what each role can do, in words, and the launch parameters,
  read-only.
- Support: the inbox (open and resolved) with channel and waiting time; a ticket with the
  conversation, a reply, the shop beside it (last sale, sales today), and Resolve with what was
  done, which goes into the audit log.

## Code

- `src/session.ts`, `src/support.ts`, `src/people.ts`, `src/fraud.ts`, `src/finance.ts`, `src/catalogue.ts`, `src/fieldops.ts` and `src/nav.ts` hold the logic, tested in
  `src/ops.test.tsx` against the in-page API. Pages in `app/` are thin; screens are in `src/`.
- The shared packages import TypeScript with .js and .mjs extensions; `next.config.mjs` maps
  those, and `mts-loader.cjs` compiles .mts, which Next's compiler reads as JavaScript.
- Type-checked with its own `tsconfig.json` (Next's module rules), from `pnpm typecheck`.
