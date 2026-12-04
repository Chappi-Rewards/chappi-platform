# chappi.store

The Chappi consumer marketing website: one page for shoppers and merchants, built with Vite, React, TypeScript and Tailwind. It is separate from the Expo app and does not connect to the backend.

```bash
npm install
npm run dev      # local development
npm run build    # production build in dist/
npm run lint
```

## Brand

Colours, type, radii and shadows in `tailwind.config.js` mirror the Chappi design system tokens. Change the design system first, then update them here.

- Fonts are self-hosted through Fontsource (Poppins for display, Lato for text). No Google Fonts request at runtime.
- Logos live in `public/brand/`. `chappi-logo-white.png` is generated from the blue PNG; replace both with exports from the vector master when it is available.
- Lottie files live in `public/lottie/` and are loaded lazily by `LottiePlayer`.

## The settle

The hero plays Chappi's signature interaction once on load: the swirl turns a quarter, then the four pillar pills (Shopping, People, Rewards, Community) drop in 120ms apart and land at their tilts with a gentle overshoot. Then nothing moves. The iOS splash plays the same timing, so opening the app feels like a continuation of the website.

| Step | Start | Duration | Easing |
| --- | --- | --- | --- |
| Swirl turns -90° to 0° and fades in | 0ms | 1600ms (fade 400ms) | cubic-bezier(0.22, 1, 0.36, 1) |
| Pill 1 to 4 drop and settle | 500ms + 120ms each | 700ms | cubic-bezier(0.34, 1.45, 0.4, 1) |
| Still | 1560ms | | |

The same values are used in `src/index.css` and `public/lottie/chappi-settle-*.json`. The supplied SwiftUI prototype is a design reference, not a second application in this workspace.

With `prefers-reduced-motion`, the hero shows the settled state immediately and section reveals are off.

## Before launch

Add confirmed App Store and Google Play URLs and official merchant and contact details when available. The site currently uses navigation links rather than placeholder download or contact links.

## Deployment

GitHub Actions builds the site on pushes to `main` and publishes `dist` to GitHub Pages. Set the Pages source to GitHub Actions and the custom domain to `chappi.store`; enable HTTPS after GitHub issues the certificate. For custom Actions deployments, GitHub uses the domain configured in Pages settings, not the `CNAME` file.

At the DNS provider, configure these records and remove conflicting parking records for the same hostnames. Keep unrelated records such as email records.

| Type | Host | Value |
| --- | --- | --- |
| A | @ | 185.199.108.153 |
| A | @ | 185.199.109.153 |
| A | @ | 185.199.110.153 |
| A | @ | 185.199.111.153 |
| CNAME | www | chappi-rewards.github.io |

Optional IPv6 AAAA records for `@`: `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, and `2606:50c0:8003::153`. Avoid wildcard DNS records. Verify the domain with GitHub to protect against takeover. DNS changes and certificate issuance can take time.

## History

This repository previously held only a starter and the UMIP concept README, now kept at `docs/umip-concept.md`. The unused `stellar-sdk`, `axios`, `react-router-dom` and `lucide-react` dependencies were removed.
