-- RoadSight Module 06: authority review, contractor work orders, repair evidence,
-- notifications and auditable workflow state transitions. This migration is additive.

ALTER TABLE road_incidents
  ADD COLUMN IF NOT EXISTS authority_organization_id UUID REFERENCES organizations(id),
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES app_users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS severity_assessed_by UUID REFERENCES app_users(id),
  ADD COLUMN IF NOT EXISTS severity_assessed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS authority_notes TEXT;

ALTER TABLE sightings
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES app_users(id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_note TEXT;

ALTER TABLE work_orders
  ADD COLUMN IF NOT EXISTS work_order_code TEXT,
  ADD COLUMN IF NOT EXISTS authority_organization_id UUID REFERENCES organizations(id),
  ADD COLUMN IF NOT EXISTS assigned_by UUID REFERENCES app_users(id),
  ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS repair_notes TEXT,
  ADD COLUMN IF NOT EXISTS repair_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS verification_notes TEXT,
  ADD COLUMN IF NOT EXISTS rework_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rework_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sla_reminder_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sla_reminder_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Assign stable, human-readable codes to existing work orders without changing their IDs.
UPDATE work_orders
SET work_order_code = 'WO-' || to_char(created_at AT TIME ZONE 'UTC', 'YYYYMMDD') || '-' || upper(substr(replace(id::text, '-', ''), 1, 8))
WHERE work_order_code IS NULL;

DO $$
DECLARE constraint_name TEXT;
BEGIN
  -- Module 01 had a CHECK limited to the original work-order states. Replace only
  -- CHECK constraints that actually reference the status column.
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'work_orders'::regclass
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
  LOOP
    EXECUTE format('ALTER TABLE work_orders DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

DO $$ BEGIN
  ALTER TABLE work_orders ADD CONSTRAINT work_orders_status_m06_ck
    CHECK (status IN ('open', 'assigned', 'accepted', 'in_progress', 'repair_submitted',
                      'rework_required', 'verified', 'rejected', 'cancelled', 'overdue'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE work_orders ADD CONSTRAINT work_orders_repair_evidence_array_m06_ck
    CHECK (jsonb_typeof(repair_evidence) = 'array');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE work_orders ADD CONSTRAINT work_orders_rework_count_m06_ck
    CHECK (rework_count >= 0 AND sla_reminder_count >= 0 AND version >= 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE road_incidents ADD CONSTRAINT road_incidents_rejection_reason_m06_ck
    CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS work_orders_code_m06_uq
  ON work_orders(work_order_code) WHERE work_order_code IS NOT NULL;
CREATE INDEX IF NOT EXISTS incidents_authority_status_m06_idx
  ON road_incidents(authority_organization_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS work_orders_authority_status_m06_idx
  ON work_orders(authority_organization_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS work_orders_contractor_status_m06_idx
  ON work_orders(assigned_contractor_id, status, due_at);
CREATE INDEX IF NOT EXISTS work_orders_incident_status_m06_idx
  ON work_orders(incident_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS sightings_reviewed_m06_idx
  ON sightings(incident_id, review_status, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS app_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id UUID NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES organizations(id),
  notification_type TEXT NOT NULL CHECK (notification_type IN (
    'work_order_assigned', 'work_order_accepted', 'work_started', 'repair_submitted',
    'repair_verified', 'rework_requested', 'work_order_cancelled', 'sla_reminder',
    'incident_reviewed'
  )),
  entity_type TEXT NOT NULL CHECK (entity_type IN ('road_incident', 'work_order', 'sighting')),
  entity_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 180),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_notifications_recipient_created_m06_idx
  ON app_notifications(recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS app_notifications_unread_m06_idx
  ON app_notifications(recipient_user_id, created_at DESC) WHERE read_at IS NULL;

COMMENT ON COLUMN road_incidents.authority_organization_id IS 'Municipal authority that has claimed/reviewed the incident; NULL means unclaimed.';
COMMENT ON COLUMN work_orders.authority_organization_id IS 'Authority organization accountable for this repair workflow; contractor organization remains in organization_id.';
COMMENT ON COLUMN work_orders.repair_evidence IS 'Private allowlisted repair-media metadata. The public API never returns physical storage paths.';
COMMENT ON COLUMN work_orders.sla_reminder_sent_at IS 'Last idempotence timestamp for a reminder scan; SLA scans notify but never silently change workflow status.';
COMMENT ON TABLE app_notifications IS 'Per-user in-app notifications. Workflow changes and SLA scan actions are also recorded in audit_events.';
