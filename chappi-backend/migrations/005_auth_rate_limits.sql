CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket text PRIMARY KEY,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL CHECK (attempts > 0)
);

CREATE INDEX IF NOT EXISTS auth_rate_limits_window_started_at_idx ON auth_rate_limits(window_started_at);
