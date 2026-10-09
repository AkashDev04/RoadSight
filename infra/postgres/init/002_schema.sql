CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 160),
  organization_type TEXT NOT NULL CHECK (organization_type IN ('municipality', 'contractor', 'platform')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID REFERENCES organizations(id),
  email TEXT NOT NULL,
  password_hash TEXT,
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 120),
  role TEXT NOT NULL CHECK (role IN ('citizen', 'authority', 'contractor', 'platform_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_lower_uq ON app_users (lower(email));
CREATE INDEX IF NOT EXISTS app_users_org_role_idx ON app_users (organization_id, role);

CREATE TABLE IF NOT EXISTS road_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_code TEXT UNIQUE,
  title TEXT NOT NULL DEFAULT 'Road hazard',
  description TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('minor', 'moderate', 'severe')),
  status TEXT NOT NULL DEFAULT 'reported' CHECK (
    status IN ('candidate', 'reported', 'under_review', 'verified', 'assigned',
               'in_progress', 'awaiting_verification', 'resolved', 'rejected', 'reopened')
  ),
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  location_accuracy_m DOUBLE PRECISION CHECK (location_accuracy_m IS NULL OR location_accuracy_m >= 0),
  location_source TEXT NOT NULL CHECK (location_source IN ('device_gps', 'exif_gps', 'manual_pin', 'authority_pin', 'unknown')),
  location_observed_at TIMESTAMPTZ,
  geom GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
  ) STORED,
  detector_confidence NUMERIC(5,4) CHECK (detector_confidence IS NULL OR detector_confidence BETWEEN 0 AND 1),
  model_version TEXT,
  first_observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  created_by UUID REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS road_incidents_geom_gix ON road_incidents USING GIST (geom);
CREATE INDEX IF NOT EXISTS road_incidents_status_severity_idx ON road_incidents (status, severity);
CREATE INDEX IF NOT EXISTS road_incidents_last_observed_idx ON road_incidents (last_observed_at DESC);

CREATE TABLE IF NOT EXISTS sightings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID REFERENCES road_incidents(id) ON DELETE SET NULL,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  location_accuracy_m DOUBLE PRECISION CHECK (location_accuracy_m IS NULL OR location_accuracy_m >= 0),
  location_source TEXT NOT NULL CHECK (location_source IN ('device_gps', 'exif_gps', 'manual_pin', 'authority_pin', 'unknown')),
  geom GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
  ) STORED,
  detector_confidence NUMERIC(5,4) CHECK (detector_confidence IS NULL OR detector_confidence BETWEEN 0 AND 1),
  evidence_uri TEXT,
  content_sha256 CHAR(64),
  created_by UUID REFERENCES app_users(id),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'accepted', 'rejected', 'duplicate')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sightings_geom_gix ON sightings USING GIST (geom);
CREATE INDEX IF NOT EXISTS sightings_incident_observed_idx ON sightings (incident_id, observed_at DESC);
CREATE INDEX IF NOT EXISTS sightings_sha_idx ON sightings (content_sha256) WHERE content_sha256 IS NOT NULL;

CREATE TABLE IF NOT EXISTS work_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id UUID NOT NULL REFERENCES road_incidents(id),
  organization_id UUID REFERENCES organizations(id),
  assigned_contractor_id UUID REFERENCES app_users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (
    status IN ('open', 'assigned', 'accepted', 'in_progress', 'repair_submitted',
               'verified', 'rejected', 'cancelled', 'overdue')
  ),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  due_at TIMESTAMPTZ,
  repair_submitted_at TIMESTAMPTZ,
  verified_at TIMESTAMPTZ,
  completion_notes TEXT,
  created_by UUID REFERENCES app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS work_orders_status_due_idx ON work_orders (status, due_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id BIGSERIAL PRIMARY KEY,
  actor_id UUID REFERENCES app_users(id),
  organization_id UUID REFERENCES organizations(id),
  entity_type TEXT NOT NULL,
  entity_id UUID,
  action TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_entity_idx ON audit_events (entity_type, entity_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_events_time_idx ON audit_events (occurred_at DESC);
COMMENT ON TABLE audit_events IS 'Append-only by application policy; production database grants must prevent updates/deletes by app roles.';
COMMENT ON COLUMN road_incidents.geom IS 'Generated WGS84 geography point derived from longitude/latitude.';
COMMENT ON COLUMN sightings.geom IS 'Generated WGS84 geography point derived from longitude/latitude.';
