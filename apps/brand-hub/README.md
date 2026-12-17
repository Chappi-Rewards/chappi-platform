# Brand Hub

Self-service web app for brands (T26, pilot scope): sign in, overview, campaigns (builder with
forecast, FCCPC certificate, launch, pause, resume, end), live and closing results with CSV,
the campaign wallet and how to fund it, and catalogue claims.

- `NEXT_PUBLIC_API_MODE` is `mock` (the default: the whole API inside the page) or `live`
  with `NEXT_PUBLIC_API_URL`.
- `pnpm --filter @chappi/brand-hub build` makes a static site in `out/`; with
  `NEXT_PUBLIC_BASE_PATH=/brand` it can be served from chappi.store/brand.
- Sign-in is by phone and code until the company sign-in (Keycloak) is set up for brands.

Sell-out reports, the supply chain view, invoices and team invites follow when their API
routes are added (BACKLOG.md).
