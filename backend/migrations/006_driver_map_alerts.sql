-- RoadSight Module 07: per-user alert repeat suppression.
-- Only incident IDs and alert timestamps are stored; route coordinates and device locations are not persisted.
CREATE TABLE IF NOT EXISTS driver_alert_state (
  user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  incident_id UUID NOT NULL REFERENCES road_incidents(id) ON DELETE CASCADE,
  last_alerted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  suppression_until TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '30 minutes'),
  alert_count INTEGER NOT NULL DEFAULT 1 CHECK (alert_count >= 1),
  PRIMARY KEY (user_id, incident_id),
  CHECK (suppression_until >= last_alerted_at)
);

CREATE INDEX IF NOT EXISTS driver_alert_state_user_suppression_m07_idx
  ON driver_alert_state (user_id, suppression_until DESC);
CREATE INDEX IF NOT EXISTS driver_alert_state_last_seen_m07_idx
  ON driver_alert_state (last_seen_at DESC);

COMMENT ON TABLE driver_alert_state IS 'Repeat-alert suppression state only; never stores driver coordinates, destinations, route geometry, or route history.';
