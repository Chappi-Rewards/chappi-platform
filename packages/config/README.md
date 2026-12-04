# Config

`params.ts` contains the platform's named launch parameters, operating limits, fraud controls and service targets. Money is in integer kobo and percentages are in basis points. Each group cites its source specification.

Existing database constraints intentionally repeat locked values as a second line of defence. New application code should import the shared parameters rather than duplicate them.
