-- The releases to come (wi-radar-calendar-events, SPEC §5.6): what a source says will come out and when (AniList's
-- next episodes), per follow source, replaced whole by each check that reads them. Derived from the source, so out of
-- the account's export; it goes with its source (and its follow, and its user). Radar publishes them on the hub's bus
-- for Envies' agenda (hub/radar/etat/agenda); they never enter the feed.
CREATE TABLE upcoming (
  source_id   TEXT NOT NULL REFERENCES follow_sources(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  kind        TEXT NOT NULL,
  title       TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  url         TEXT,
  at          TEXT NOT NULL,
  PRIMARY KEY (source_id, external_id)
);
CREATE INDEX upcoming_at ON upcoming(at);
