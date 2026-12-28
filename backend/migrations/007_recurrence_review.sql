-- RoadSight Module 08: repeat-pothole candidates require human review.
-- This table records candidate evidence only; scanning never changes incident status.
CREATE TABLE IF NOT EXISTS recurrence_review_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES road_incidents(id) ON DELETE CASCADE,
  sighting_id UUID NOT NULL REFERENCES sightings(id) ON DELETE CASCADE,
  distance_meters NUMERIC(10,1) NOT NULL CHECK (distance_meters >= 0 AND distance_meters <= 50),
  hours_after_resolution NUMERIC(10,2) NOT NULL CHECK (hours_after_resolution >= 72),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  reviewed_by UUID REFERENCES app_users(id),
  reviewed_at TIMESTAMPTZ,
  review_notes TEXT CHECK (review_notes IS NULL OR length(review_notes) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (incident_id, sighting_id)
);
CREATE INDEX IF NOT EXISTS recurrence_review_status_created_m08_idx
  ON recurrence_review_events(status, created_at DESC);
CREATE INDEX IF NOT EXISTS recurrence_review_incident_m08_idx
  ON recurrence_review_events(incident_id, created_at DESC);
COMMENT ON TABLE recurrence_review_events IS 'Candidate evidence that a previously resolved hazard may have reappeared after at least 72 hours within 50 metres; human review is required before reopening.';
