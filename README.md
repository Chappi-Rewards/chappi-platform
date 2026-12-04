# Chappi

This workspace contains three parts of the Chappi system:

- [Mobile app](./chappi-app/README.md): Expo app for Android and iOS, connected to the backend for supported account and loyalty features.
- [Backend](./chappi-backend/README.md): development API and PostgreSQL ledger.
- [Website](./chappi-website/README.md): a separate public-facing marketing site; it does not provide sign-in or connect to the backend.
- [MTN infrastructure](./infra/mtn/README.md): locally integrated deployment configurations; not provisioned or production-ready.

The supplied SwiftUI prototype is a design reference, not a second mobile app. The website source already incorporates both supplied website patches. Its Lottie files match the separate animation archive; the app uses the shared success animation for completed actions. Mobile theme colours match the SwiftUI and website design tokens.

These are development foundations, not a production release. See the app and backend READMEs for current limitations and setup.
