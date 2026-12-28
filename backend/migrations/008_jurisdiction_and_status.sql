-- 008: jurisdiction boundaries (auto-assignment to the municipality that covers a location) and citizen status notifications.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS jurisdiction_geom geometry(MultiPolygon, 4326);
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS jurisdiction_label text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS jurisdiction_source text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS jurisdiction_updated_at timestamptz;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_jurisdiction_source_check;
ALTER TABLE organizations ADD CONSTRAINT organizations_jurisdiction_source_check
  CHECK (jurisdiction_source IS NULL OR jurisdiction_source IN ('osm_boundary', 'drawn', 'circle', 'geojson_upload'));
CREATE INDEX IF NOT EXISTS organizations_jurisdiction_gix ON organizations USING GIST (jurisdiction_geom);

ALTER TABLE road_incidents ADD COLUMN IF NOT EXISTS assignment_method text;
ALTER TABLE road_incidents ADD COLUMN IF NOT EXISTS assigned_at timestamptz;
ALTER TABLE road_incidents DROP CONSTRAINT IF EXISTS road_incidents_assignment_method_check;
ALTER TABLE road_incidents ADD CONSTRAINT road_incidents_assignment_method_check
  CHECK (assignment_method IS NULL OR assignment_method IN ('jurisdiction', 'manual', 'legacy'));
CREATE INDEX IF NOT EXISTS road_incidents_unassigned_idx ON road_incidents (created_at DESC) WHERE authority_organization_id IS NULL;

-- Existing assignments predate jurisdictions.
UPDATE road_incidents SET assignment_method = 'legacy', assigned_at = COALESCE(assigned_at, updated_at) WHERE authority_organization_id IS NOT NULL AND assignment_method IS NULL;

-- The active municipality whose boundary covers a point; the smallest boundary wins when boundaries overlap.
CREATE OR REPLACE FUNCTION find_jurisdiction(p_lat double precision, p_lng double precision) RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT o.id FROM organizations o
  WHERE o.is_active = TRUE AND o.organization_type = 'municipality' AND o.jurisdiction_geom IS NOT NULL
    AND ST_Covers(o.jurisdiction_geom, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326))
  ORDER BY ST_Area(o.jurisdiction_geom::geography) ASC, o.id ASC
  LIMIT 1
$$;

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'app_notifications'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%notification_type%' LOOP
    EXECUTE format('ALTER TABLE app_notifications DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
ALTER TABLE app_notifications ADD CONSTRAINT app_notifications_notification_type_check CHECK (notification_type IN (
  'work_order_assigned', 'work_order_accepted', 'work_started', 'repair_submitted', 'repair_verified', 'rework_requested',
  'work_order_cancelled', 'sla_reminder', 'incident_reviewed', 'incident_assigned', 'incident_status_update'));
