# Handoff

## What changed
- U05-1: the supplier portal shell in apps/supplier-portal (Next.js 16, phone-first), with
  sign-in and Orders. U05 is split: 1 orders, 2 deliveries and money, 3 shops, price list and
  more.
- Contract: Me gains an optional supplierId, the supplier a distributor user works for; the
  mock returns it in the profile and at sign-in.
- Orders: new, confirmed and disputed; an order's lines, routing fee and net; confirm into a
  delivery window or decline with a reason.

## Decisions
- The portal is a phone-first web app, as the designs are phone-sized and the stack names
  Next.js for portals; sign-in by phone code until Keycloak.

## Open issues
- A page reload signs the person out (session in memory until Keycloak).
- The backend services (T02A to T33) are not built; every app runs on the mock API.

## Next task
- U05-2: deliveries (driver jobs, proof of delivery, disputes) and money (settlements,
  statement).
