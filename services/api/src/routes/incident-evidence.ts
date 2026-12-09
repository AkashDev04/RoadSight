import type { Express, Request, RequestHandler, Response } from "express";
import path from "node:path";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";
import { EVIDENCE_MIME, sightingEvidencePath } from "../domain/evidence-review.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wrap = (h: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => { void Promise.resolve(h(req, res)).catch(next); };

/** Same scope rules as GET /incidents/:id. Returns the incident id, or null after sending an error. */
async function scoped(pool: Pool, req: Request, res: Response): Promise<string | null> {
  const user = req.authUser;
  if (!user || (user.role !== "authority" && user.role !== "platform_admin")) { res.status(user ? 403 : 401).json({ error: user ? "forbidden" : "authentication_required", message: "Only authorities and platform administrators can review evidence." }); return null; }
  if (user.role === "authority" && !user.organizationId) { res.status(403).json({ error: "organization_required", message: "This authority account must belong to a municipality." }); return null; }
  if (!UUID.test(req.params.id)) { res.status(400).json({ error: "invalid_incident_id", message: "Incident ID must be a UUID." }); return null; }
  const r = await pool.query("SELECT id, authority_organization_id FROM road_incidents WHERE id = $1 AND status <> 'rejected'", [req.params.id]);
  const row = r.rows[0] as { id: string; authority_organization_id: string | null } | undefined;
  if (!row || (user.role === "authority" && row.authority_organization_id && row.authority_organization_id !== user.organizationId)) {
    res.status(404).json({ error: "incident_not_found", message: "The incident does not exist in your scope." }); return null;
  }
  return row.id;
}

export function registerIncidentEvidenceRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const requireSession = authenticate(pool, jwtSecret);

  // Reporter identity is intentionally not returned.
  app.get("/api/v1/incidents/:id/sightings", requireSession, wrap(async (req, res) => {
    const id = await scoped(pool, req, res); if (!id) return;
    const r = await pool.query(
      `SELECT id, observed_at, media_kind, media_mime_type, latitude, longitude, location_accuracy_m, location_source,
              location_observed_at, location_provenance, detector_confidence, detection_summary,
              match_status, match_reason, matching_confidence, match_details, review_status, created_at,
              (evidence_uri LIKE 'local://sightings/%') AS evidence_available
       FROM sightings WHERE incident_id = $1 ORDER BY observed_at DESC LIMIT 50`, [id]);
    res.json({ sightings: r.rows, note: "Detections are AI candidates. Location provenance shows how coordinates were obtained; it is not proof of authenticity." });
  }));

  app.get("/api/v1/incidents/:id/sightings/:sightingId/evidence", requireSession, wrap(async (req, res) => {
    const id = await scoped(pool, req, res); if (!id) return;
    if (!UUID.test(req.params.sightingId)) { res.status(400).json({ error: "invalid_sighting_id", message: "Sighting ID must be a UUID." }); return; }
    const r = await pool.query("SELECT evidence_uri, media_mime_type FROM sightings WHERE id = $1 AND incident_id = $2", [req.params.sightingId, id]);
    const row = r.rows[0] as { evidence_uri: string | null; media_mime_type: string | null } | undefined;
    const root = path.resolve(process.env.EVIDENCE_STORAGE_PATH ?? path.resolve(process.cwd(), "data/evidence"));
    const file = row ? sightingEvidencePath(row.evidence_uri, root) : null;
    if (!row || !file || !row.media_mime_type || !EVIDENCE_MIME.has(row.media_mime_type)) { res.status(404).json({ error: "evidence_not_found", message: "The evidence does not exist or is not accessible." }); return; }
    res.sendFile(file, { dotfiles: "deny", headers: { "Content-Type": row.media_mime_type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" } },
      (err) => { if (err && !res.headersSent) res.status(404).json({ error: "evidence_missing", message: "The evidence file is missing from storage." }); });
  }));
}
