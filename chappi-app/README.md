# Chappi mobile app

Expo, React Native and TypeScript app for Android and iOS. The companion development backend is in `..\chappi-backend`.

## Run locally

1. Install Node.js LTS and PostgreSQL, then set up and start the backend using its README.
2. From this directory run `npm install` (or use the existing pnpm lockfile).
3. Set `EXPO_PUBLIC_API_URL` to the backend address before starting Expo. For example, in PowerShell:

   ```powershell
   $env:EXPO_PUBLIC_API_URL = 'http://127.0.0.1:3000'
   npm.cmd start
   ```

   A physical device or emulator needs an address reachable from that device; `127.0.0.1` refers to the device itself. For a trusted local network, configure the backend to bind to the appropriate interface and use the computer's LAN address. Development HTTP exposes credentials and tokens to the local network; do not use it on an untrusted network. Production app builds require HTTPS.
4. Open in Expo Go or an Android/iOS simulator. For the development OTP provider, the sign-in code is printed in the backend console; no SMS is sent.

## Implemented and limitations

- Phone sign-in connects to the backend and stores the session in SecureStore. Only development OTP delivery is currently implemented; it is forbidden in production.
- New accounts start at zero points. Daily check-in points are retired and not issued. Legacy balances migrate as opening entries under the 1 point = ₦1 launch rule, funded from the Chappi launch budget and expiring 12 months after conversion.
- Chappi for Business creates canonical sale records with product lines and quantities, and issues a single-use 15-minute sale QR. The shopper app claims the QR once. Merchant rewards use a configurable 0.5%–5% sale rate, with 1% as the default; POS rollout and offline sales remain required.
- A centrally managed catalogue feeds account-specific shopping lists. Estimates use the latest catalogue prices and the purchase earning rule; actual prices and eligibility are confirmed at checkout.
- Account notifications for check-ins and verified purchases are stored and can be marked read. Push delivery is not implemented.
- Code requests, completed check-ins and purchase claims show a branded confirmation dialog using the shared Chappi success animation; reduced-motion users see a static icon instead.
- The native launch screen shows the Chappi logo, followed by the supplied splash animation once per app launch. Reduced-motion settings skip the animation. Native splash configuration requires a new app build and is not fully represented by Expo Go.
- Redemption is PIN-protected and reserves/deducts points only in a provider-connected transaction. VTpass credentials are external configuration; until configured, live fulfilment returns a controlled unavailable response. Campaign activation, support contacts and final counsel-approved legal text require operator/configuration work.
- This is a development foundation, not a production-ready release. The backend README lists required integration and security work.

Run `npm run typecheck` to check the app. A successful Expo export is a JavaScript bundle, not a native release build or a device test.
