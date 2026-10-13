import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";
import type { PublicUser, Role } from "../auth/security.js";

class RecurrenceError extends Error {
  constructor(readonly statusCode: number, readonly errorCode: string, message: string) { super(message); }
}
type AsyncHandler = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncHandler): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch((error: unknown) => {
    if (error instanceof RecurrenceError) {
      res.status(error.statusCode).json({ error: error.errorCode, message: error.message });
      return;
    }
    next(error);
  });
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function userFor(req: Request): PublicUser {
  if (!req.authUser) throw new RecurrenceError(401, "authentication_required", "Sign in to access recurrence review.");
  return req.authUser;
}
function requireRole(user: PublicUser, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw new RecurrenceError(403, "forbidden", "Only authorized municipality staff or platform administrators can review recurrence candidates.");
}
function authorityScope(user: PublicUser): string | null {
  if (user.role === "platform_admin") return null;
  if (user.role !== "authority" || !user.organizationId) throw new RecurrenceError(403, "organization_required", "This account must belong to a municipality to review recurrence candidates.");
  return user.organizationId;
}
function limitValue(raw: unknown): number {
  if (raw === undefined) return 50;
  const value = typeof raw === "string" ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < 1 || value > 100) throw new RecurrenceError(400, "invalid_limit", "limit must be an integer between 1 and 100.");
  return value;
}
const scanLimiter = rateLimit({ windowMs: 60_000, limit: 3, standardHeaders: true, legacyHeaders: false });

export function registerRecurrenceRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const requireSession = authenticate(pool, jwtSecret);

  app.post("/api/v1/recurrence/scan", requireSession, scanLimiter, asyncRoute(async (req, res) => {
    const user = userFor(req);
    requireRole(user, "authority", "platform_admin");
    const organizationId = authorityScope(user);
    // This bounded, repeatable scan creates review records only. It never reopens an incident.
    const inserted = await pool.query<{ id: string }>(
      `WITH candidates AS (
         SELECT ri.id AS incident_id, s.id AS sighting_id,
                round(ST_Distance(ri.geom, s.geom)::numeric, 1) AS distance_meters,
                round((EXTRACT(EPOCH FROM (s.observed_at - ri.resolved_at)) / 3600)::numeric, 2) AS hours_after_resolution
         FROM road_incidents ri
         JOIN sightings s ON ST_DWithin(ri.geom, s.geom, 50)
         WHERE ri.status = 'resolved'
           AND ri.resolved_at IS NOT NULL
           AND s.observed_at >= ri.resolved_at + INTERVAL '72 hours'
           AND s.review_status <> 'rejected'
           AND (s.location_accuracy_m IS NULL OR s.location_accuracy_m <= 50)
           AND ($1::uuid IS NULL OR ri.authority_organization_id = $1::uuid)
           AND NOT EXISTS (
             SELECT 1 FROM recurrence_review_events existing
             WHERE existing.incident_id = ri.id AND existing.sighting_id = s.id
           )
           AND CASE
                 WHEN COALESCE(s.detection_summary->>'detectionCount', '') ~ '^[0-9]+$'
                   THEN (s.detection_summary->>'detectionCount')::integer
                 ELSE 0
               END > 0
         ORDER BY s.observed_at DESC
         LIMIT 500
       )
       INSERT INTO recurrence_review_events (incident_id, sighting_id, distance_meters, hours_after_resolution)
       SELECT incident_id, sighting_id, distance_meters, hours_after_resolution FROM candidates
       ON CONFLICT (incident_id, sighting_id) DO NOTHING
       RETURNING id`,
      [organizationId],
    );
    res.json({
      created: inserted.rowCount ?? inserted.rows.length,
      message: "Recurrence scan complete. Candidates remain pending until an authorized reviewer confirms or dismisses them.",
      humanReviewRequired: true,
    });
  }));

  app.get("/api/v1/recurrence/reviews", requireSession, asyncRoute(async (req, res) => {
    const user = userFor(req);
    requireRole(user, "authority", "platform_admin");
    const organizationId = authorityScope(user);
    const limit = limitValue(req.query.limit);
    const statusRaw = req.query.status;
    if (statusRaw !== undefined && (typeof statusRaw !== "string" || !["pending", "confirmed", "dismissed"].includes(statusRaw))) {
      throw new RecurrenceError(400, "invalid_status", "status must be pending, confirmed, or dismissed.");
    }
    const params: Array<string | number | null> = [limit];
    let statusFilter = "";
    if (typeof statusRaw === "string") {
      params.push(statusRaw);
      statusFilter = `AND r.status = $${params.length}`;
    }
    params.push(organizationId);
    const orgIndex = params.length;
    const result = await pool.query(
      `SELECT r.id, r.incident_id, r.sighting_id, r.distance_meters, r.hours_after_resolution,
              r.status, r.review_notes, r.reviewed_at, r.created_at,
              ri.incident_code, ri.title AS incident_title, ri.severity, ri.status AS incident_status,
              ri.latitude, ri.longitude, ri.resolved_at, s.observed_at AS sighting_observed_at,
              s.location_source, s.detector_confidence
       FROM recurrence_review_events r
       JOIN road_incidents ri ON ri.id = r.incident_id
       JOIN sightings s ON s.id = r.sighting_id
       WHERE ($${orgIndex}::uuid IS NULL OR ri.authority_organization_id = $${orgIndex}::uuid)
         ${statusFilter}
       ORDER BY CASE WHEN r.status='pending' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT $1`,
      params,
    );
    res.json({ reviews: result.rows, reviewPolicy: { minimumHoursAfterResolution: 72, maximumDistanceMeters: 50, automaticReopen: false } });
  }));

  app.post("/api/v1/recurrence/reviews/:id", requireSession, asyncRoute(async (req, res) => {
    const user = userFor(req);
    requireRole(user, "authority", "platform_admin");
    const organizationId = authorityScope(user);
    const eventId = req.params.id;
    if (!uuidPattern.test(eventId)) throw new RecurrenceError(400, "invalid_id", "Review ID must be a UUID.");
    const action = req.body?.action;
    if (action !== "confirm_recurrence" && action !== "dismiss") {
      throw new RecurrenceError(400, "invalid_action", "action must be confirm_recurrence or dismiss.");
    }
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim() : "";
    if (notes.length < 8 || notes.length > 2000) {
      throw new RecurrenceError(400, "review_notes_required", "Provide review notes containing 8–2000 characters.");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const found = await client.query<{
        id: string; incident_id: string; status: string; incident_status: string;
        authority_organization_id: string | null; created_by: string | null; incident_code: string | null;
      }>(
        `SELECT r.id, r.incident_id, r.status, ri.status AS incident_status,
                ri.authority_organization_id, ri.created_by, ri.incident_code
         FROM recurrence_review_events r JOIN road_incidents ri ON ri.id = r.incident_id
         WHERE r.id = $1 FOR UPDATE OF r, ri`,
        [eventId],
      );
      const row = found.rows[0];
      if (!row) throw new RecurrenceError(404, "review_not_found", "Recurrence review was not found in your scope.");
      if (user.role === "authority" && row.authority_organization_id !== organizationId) {
        throw new RecurrenceError(404, "review_not_found", "Recurrence review was not found in your scope.");
      }
      if (row.status !== "pending") throw new RecurrenceError(409, "review_already_completed", "This recurrence candidate has already been reviewed.");

      if (action === "confirm_recurrence") {
        if (row.incident_status !== "resolved") throw new RecurrenceError(409, "incident_no_longer_resolved", "The incident is no longer resolved; refresh the review queue.");
        await client.query(
          `UPDATE road_incidents
           SET status='reopened', resolved_at=NULL, reviewed_by=$2, reviewed_at=now(),
               authority_organization_id=COALESCE(authority_organization_id,$3::uuid),
               authority_notes=concat_ws(E'\\n', NULLIF(authority_notes,''), $4), updated_at=now()
           WHERE id=$1`,
          [row.incident_id, user.id, organizationId, `Recurrence review: ${notes}`],
        );
      }
      await client.query(
        `UPDATE recurrence_review_events SET status=$2, reviewed_by=$3, reviewed_at=now(), review_notes=$4 WHERE id=$1`,
        [eventId, action === "confirm_recurrence" ? "confirmed" : "dismissed", user.id, notes],
      );
      await client.query(
        `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
         VALUES ($1,$2,'recurrence_review',$3,$4,$5::jsonb)`,
        [user.id, organizationId ?? row.authority_organization_id, eventId,
          action === "confirm_recurrence" ? "recurrence.confirmed_and_incident_reopened" : "recurrence.dismissed",
          JSON.stringify({ incidentId: row.incident_id, notes })],
      );
      if (action === "confirm_recurrence" && row.created_by) {
        await client.query(
          `INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
           VALUES ($1,$2,'incident_reviewed','road_incident',$3,'Previously repaired hazard reopened',$4,$5::jsonb)`,
          [row.created_by, organizationId ?? row.authority_organization_id, row.incident_id,
            `An authorized reviewer confirmed a possible recurrence and reopened ${row.incident_code ?? "the road hazard"}.`,
            JSON.stringify({ action: "reopened", recurrenceReviewId: eventId })],
        );
      }
      await client.query("COMMIT");
      res.json({
        status: action === "confirm_recurrence" ? "confirmed" : "dismissed",
        incidentReopened: action === "confirm_recurrence",
        message: action === "confirm_recurrence"
          ? "Recurrence confirmed by a human reviewer; the incident has been reopened for another repair cycle."
          : "Recurrence candidate dismissed. The incident status was not changed.",
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }));
}
