# Handoff

## What changed
- U02-2: onboarding in the field app, from the Onboard tab or a planned shop's visit.
- Step 1 shop details; step 2 the owner's own setup as the bank reports it; step 3 shop front
  photo, GPS and landmark; step 4 kit and the test sale; Finish puts the shop live.
- Contract: POST /v1/photos (uploadPhoto), a base64 JPEG within PHOTO_MAX_BYTES, field roles
  only; mock, example, rules test and README line.
- New params PHOTO_MAX_EDGE_PX, PHOTO_JPEG_QUALITY_PERCENT, PHOTO_MAX_BYTES (DECISIONS.md).
- Camera and GPS behind a Device interface; the Expo version uses expo-image-picker,
  expo-image-manipulator and expo-location.

## Decisions
- The design's QR for the owner to install the app waits for a confirmed install link
  (BACKLOG.md); the screen tells the agent what the owner does instead.

## Open issues
- Not yet run on a physical phone by the project owner; camera and GPS need a real phone.

## Next task
- U02-3: follow-ups, audits with photos, kit in the bag and kit requests.
