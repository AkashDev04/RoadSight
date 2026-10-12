-- RoadSight Module 05: additive matching metadata and conservative canonical incidents.
-- Existing sightings, evidence files, users, incidents and database volumes are preserved.

ALTER TABLE sightings
  ADD COLUMN IF NOT EXISTS match_status TEXT NOT NULL DEFAULT 'unmatched',
  ADD COLUMN IF NOT EXISTS match_reason TEXT,
  ADD COLUMN IF NOT EXISTS matching_confidence NUMERIC(5,4),
  ADD COLUMN IF NOT EXISTS match_details JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE road_incidents
  ADD COLUMN IF NOT EXISTS matching_method TEXT,
  ADD COLUMN IF NOT EXISTS matching_confidence NUMERIC(5,4),
  ADD COLUMN IF NOT EXISTS matching_details JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Severity is not inferable from detector confidence or box size. New automated
-- candidates therefore use 'unknown' until a human authority assesses severity.
DO $$
DECLARE constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class tbl ON tbl.oid = con.conrelid
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    WHERE ns.nspname = current_schema()
      AND tbl.relname = 'road_incidents'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%severity%'
  LOOP
    EXECUTE format('ALTER TABLE road_incidents DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

DO $$ BEGIN
  ALTER TABLE road_incidents ADD CONSTRAINT road_incidents_severity_m05_ck
    CHECK (severity IN ('unknown', 'minor', 'moderate', 'severe'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_match_status_m05_ck
    CHECK (match_status IN ('unmatched', 'matched', 'created_candidate', 'needs_review', 'location_required', 'not_candidate', 'authority_linked'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_matching_confidence_m05_ck
    CHECK (matching_confidence IS NULL OR matching_confidence BETWEEN 0 AND 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE road_incidents ADD CONSTRAINT road_incidents_matching_confidence_m05_ck
    CHECK (matching_confidence IS NULL OR matching_confidence BETWEEN 0 AND 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS sightings_match_status_created_m05_idx
  ON sightings (match_status, created_at DESC);
CREATE INDEX IF NOT EXISTS road_incidents_status_last_observed_m05_idx
  ON road_incidents (status, last_observed_at DESC);
CREATE INDEX IF NOT EXISTS road_incidents_code_m05_idx
  ON road_incidents (incident_code) WHERE incident_code IS NOT NULL;

COMMENT ON COLUMN sightings.match_status IS 'Automated matching disposition, distinct from human review_status.';
COMMENT ON COLUMN sightings.match_details IS 'Bounded algorithm version and candidate summaries; not a proof of real-world identity.';
COMMENT ON COLUMN road_incidents.severity IS 'Unknown for auto-created candidates until an authorized human assesses severity.';
