# Notifications

One way to send anything to anyone. T07-1 built the service, fallback, templates, the delivery
log and sign-in codes; T07-2 the live providers and push tokens. Delivery receipts follow.

## Public interface (`index.ts`)

- `NotificationsService.send(recipient, template, data, channels)`: `recipient` is `{ userId }`
  or `{ phone }` (for someone with no account yet). Channels are tried in order; each gets the
  template's timeout (5 seconds for codes, `NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS` in params.ts) and the
  next is tried on a failure or silence. Returns the channel that took it, or `failed`.
- `ChannelAdapter` is what each provider implements; `FakeChannel` records messages and can be
  told to fail or stall. src/adapters.ts is the only place providers are chosen, from
  `NOTIFY_PUSH_ADAPTER`, `NOTIFY_SMS_ADAPTER` and `NOTIFY_WHATSAPP_ADAPTER`. A setting may name
  several providers in order (`ProviderChain`). Fakes are refused in production.
- `ContactBook` finds a user's phone and push tokens; Identity provides it.
- `NotificationsSendCode` is Identity's `SendCode` over this service: SMS, then WhatsApp. Turn
  it on with `SEND_CODE_ADAPTER=notifications`.
- `NotificationsSaleCode` is Verification's `SaleCodeSender`: the `sale_code` template (the
  code and the shop's name), SMS then WhatsApp, on the same `SEND_CODE_ADAPTER` setting.
- `queue(client, userId, template, data, channels)` writes a message in the caller's
  transaction, for event consumers: in-app shows at once, other channels wait for
  `sendQueued()`, which the API runs every 5 seconds. Templates holding a secret are never
  queued. `sale_receipt` is the shopper's receipt for a sale.
- `TEMPLATES`: English text per channel with `{placeholders}`; fields marked secret (the code)
  are stored masked.

- `Inbox` (`inboxModule(pool)`): the shopper's in-app messages, newest first, with the unread
  count. Routes: `GET /v1/me/notifications` and `POST /v1/me/notifications/read`.

## Providers

| Setting value | Provider | Needs |
| --- | --- | --- |
| sms `termii` | Termii, DND route | `TERMII_API_KEY`, `TERMII_SENDER_ID` (`TERMII_BASE_URL` optional) |
| sms `africastalking` | Africa's Talking bulk SMS | `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID` (`AT_BASE_URL` optional) |
| whatsapp `whatsapp_cloud` | Meta WhatsApp Cloud API | `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_CODE_TEMPLATE` (approved authentication template; `WHATSAPP_TEMPLATE_LANGUAGE`, `WHATSAPP_API_VERSION` optional) |
| push `fcm` | Firebase Cloud Messaging v1, Android and iPhone | `FCM_SERVICE_ACCOUNT`: the service account JSON, base64. iPhones need the APNs key uploaded to Firebase. |

Launch setting: `NOTIFY_SMS_ADAPTER=termii,africastalking`, `NOTIFY_WHATSAPP_ADAPTER=whatsapp_cloud`,
`NOTIFY_PUSH_ADAPTER=fcm`, `SEND_CODE_ADAPTER=notifications`. Keys live in the secrets store,
never in code. Each provider is tested against its documented requests and answers.

Phones register their push token with `PUT /v1/me/push-token` (Identity); the contact book
returns up to five tokens per person.

## Data

`notify.messages` keeps each message (user, or the phone's keyed hash, never the number) and
`notify.deliveries` one row per attempt with provider, reference, final status and error.
Sending reaches providers, so it runs outside any request transaction.
