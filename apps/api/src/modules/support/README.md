# Support

Tickets from shoppers, stores and distributors, and the Ops console's support inbox.

## Public interface (`index.ts`)

- `support(deps)` returns the Nest module and the service. `nameOf` and `storeOf` come from
  Identity, `stores` from Offers and stock (`store`), `activity` from Verification
  (`storeActivity`: last verified sale and today's count).

## Routes

| Route | Who | What |
| --- | --- | --- |
| POST /v1/support/tickets | shoppers, store staff, distributors | Opens a ticket with its first message; a store's ticket is filed against the store. |
| GET /v1/support/tickets | the same | The caller's tickets with their messages, newest first. |
| POST /v1/support/tickets/{ticketId}/messages | the asker, or ops support | A message. Support's reply stops the wait clock; the customer's starts it again and reopens a resolved ticket. |
| GET /v1/ops/support/tickets | ops_support, ops_admin | Longest waiting first, by `status`. |
| GET /v1/ops/support/tickets/{ticketId} | ops_support, ops_admin | The ticket with the store it is about and how its day is going. |
| POST /v1/ops/support/tickets/{ticketId}/resolve | ops_support, ops_admin | Closes it with a note, written to `audit.audit_log`. |

## Data

`support.tickets` and append-only `support.messages` (migration 0033). Events: `ticket.opened`,
`ticket.customer_replied`, `ticket.support_replied`, `ticket.resolved`.

`apps/api/src/audit.ts` (`recordAudit`) writes the audit log for any module's ops action.
