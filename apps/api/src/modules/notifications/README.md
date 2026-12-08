# Notifications

One way to send anything to anyone. T07-1 builds the service, fallback, templates, the delivery
log and sign-in codes; T07-2 adds the live providers, push tokens and delivery receipts.

## Public interface (`index.ts`)

- `NotificationsService.send(recipient, template, data, channels)`: `recipient` is `{ userId }`
  or `{ phone }` (for someone with no account yet). Channels are tried in order; each gets the
  template's timeout (5 seconds for codes, `NOTIFY_CODE_CHANNEL_TIMEOUT_SECONDS` in params.ts) and the
  next is tried on a failure or silence. Returns the channel that took it, or `failed`.
- `ChannelAdapter` is what each provider implements; `FakeChannel` records messages and can be
  told to fail or stall. Startup (src/runtime.ts) picks one adapter per channel from
  `NOTIFY_PUSH_ADAPTER`, `NOTIFY_SMS_ADAPTER` and `NOTIFY_WHATSAPP_ADAPTER`; only `fake` exists
  until T07-2, and fakes are refused in production.
- `ContactBook` finds a user's phone and push tokens; Identity provides it.
- `NotificationsSendCode` is Identity's `SendCode` over this service: SMS, then WhatsApp. Turn
  it on with `SEND_CODE_ADAPTER=notifications`.
- `TEMPLATES`: English text per channel with `{placeholders}`; fields marked secret (the code)
  are stored masked.

## Data

`notify.messages` keeps each message (user, or the phone's keyed hash, never the number) and
`notify.deliveries` one row per attempt with provider, reference, final status and error.
Sending reaches providers, so it runs outside any request transaction.
