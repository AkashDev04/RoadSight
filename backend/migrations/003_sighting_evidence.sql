-- RoadSight Module 04: additive location provenance and evidence persistence.
-- This migration extends the existing sightings table; it does not drop or rewrite existing rows.

ALTER TABLE sightings ALTER COLUMN latitude DROP NOT NULL;
ALTER TABLE sightings ALTER COLUMN longitude DROP NOT NULL;

ALTER TABLE sightings ADD COLUMN IF NOT EXISTS location_observed_at TIMESTAMPTZ;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS location_provenance JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_kind TEXT NOT NULL DEFAULT 'image';
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_mime_type TEXT;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_size_bytes BIGINT;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_original_filename TEXT;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_captured_at TIMESTAMPTZ;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS media_capture_time_source TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS detection_request_id UUID;
ALTER TABLE sightings ADD COLUMN IF NOT EXISTS detection_summary JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_location_pair_ck CHECK (
    (latitude IS NULL AND longitude IS NULL AND location_source = 'unknown') OR
    (latitude IS NOT NULL AND longitude IS NOT NULL)
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_media_kind_ck CHECK (media_kind IN ('image', 'video'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_media_size_ck CHECK (media_size_bytes IS NULL OR media_size_bytes >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE sightings ADD CONSTRAINT sightings_capture_time_source_ck CHECK (
    media_capture_time_source IN ('exif_datetime', 'user_supplied', 'unknown')
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS sightings_created_by_created_idx ON sightings (created_by, created_at DESC);
CREATE INDEX IF NOT EXISTS sightings_review_created_idx ON sightings (review_status, created_at DESC);
CREATE INDEX IF NOT EXISTS sightings_detection_request_idx ON sightings (detection_request_id) WHERE detection_request_id IS NOT NULL;

COMMENT ON COLUMN sightings.location_provenance IS 'Minimal provenance documenting how submitted coordinates were selected; values are claims, not tamper-proof device attestation.';
COMMENT ON COLUMN sightings.media_metadata IS 'Allowlisted technical/capture metadata only; unrestricted EXIF, serial numbers, comments and maker notes are not retained.';
COMMENT ON COLUMN sightings.detection_summary IS 'Signed Module 03 inference summary associated with the exact media SHA-256 digest.';
COMMENT ON COLUMN sightings.evidence_uri IS 'Local evidence reference (local://sightings/<generated filename>); evidence bytes live in the configured persistent evidence directory.';
