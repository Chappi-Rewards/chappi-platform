# Field operations

Field agents onboard and follow up shops; supervisors and city managers watch their people; ops
runs each city's launch (flows/field.md).

## Public interface (`index.ts`)

- `field(deps)` returns the Nest module and the service. Dependencies: `identity` (owner by
  phone, owner membership, app uses), `stores` (Offers: make an onboarding store, activate,
  offer count, active stores), `sales` (Verification `salesSummary`), `payoutAccount`
  (Payments), `distributorsIn` (Supply), and `photos` (a `PhotoStore`).
- `scheduleAudits` is run by the API's worker; `photo` serves the database photo store's images
  at `/photos/{id}.jpg` (staging).

## Onboarding

Start (owner's phone; resend is the same onboarding) → location (photo, place, landmark; the
store is made here, `onboarding`, owned by the owner) → the owner signs in on their phone and
sets a payout account → kit (from the agent's bag) → a first verified sale → finish (store goes
`active`, kit leaves the bag). Kiosks and market stalls become provisions stores.

## Routes

| Route | Who | What |
| --- | --- | --- |
| GET /v1/field/today, prospects, onboardings, kit, kit-requests, follow-ups, audits | field_agent | The day's plan and each step above; follow-ups at FOLLOW_UP_VISIT_DAYS; audits with 1 to AUDIT_MAX_PHOTOS photos. |
| GET /v1/field/team, /team/{agentId} | field_supervisor | Their agents. |
| POST /v1/photos | field and store staff | A JPEG up to 5 MB. |
| GET /v1/ops/field, agents/{id}, hubs, cities, cities/{city}/checklist | ops_admin, city_manager (own city), ops_support | Figures, hubs below reorder level, launch status. |
| POST /v1/ops/field/agents/{id}/ride-along | ops_admin, city_manager, the agent's supervisor | Audited. |
| POST /v1/ops/cities/{city}/checklist/{item}/done | ops_admin, city_manager | A note; distributors and hubs are checked; audited. A city with every item done is live. |

## Data

Migration 0038: schema `field` (hubs, people, prospects, onboardings, kit requests, follow-up
visits, audits, ride-alongs, cities, checklist, photos). Events on `field.outbox`.
