# UI

The Chappi design system for web belongs here.

`tokens.json` is copied from the Chappi design system: colours, type styles, spacing, radii,
shadows, tilt and strokes. Change the design system, then copy the file again; never edit a
value here by hand. `src/tokens.mts` exposes the tokens to web and mobile code with:

- `tiltFor(surface, name)`: calm surfaces (money, receipts, support) are never tilted.
- `contrast(a, b)` and `meetsTextContrast(fg, bg)`: WCAG contrast, minimum 4.5 to 1 for text.
- `touchTargetMin`: 44 px for every control.

Components and Storybook arrive in U00-2.
