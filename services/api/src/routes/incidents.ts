import type { Express, Request, RequestHandler, Response } from "express";
import type { Pool } from "pg";
import { authenticate, allowRoles } from "../auth/middleware.js";
import { matchPersistedSighting } from "../domain/match-persisted-sighting.js";

const asyncRoute = (handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch(next);
};

function boundedInteger(raw: unknown, fallback: number, minimum: number, maximum: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "string" || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function optionalFinite(raw: unknown): number | null {
  if (raw === undefined) return null;
  if (typeof raw !== "string" || raw.trim() === "") return Number.NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : Number.NaN;
}

function validateCoordinates(latitude: number | null, longitude: number | null): string | null {
  if (latitude === null && longitude === null) return null;
  if (latitude === null || longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return "Provide both a valid latitude (-90..90) and longitude (-180..180), or omit both.";
  }
  return null;
}

export function registerIncidentRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const requireSession = authenticate(pool, jwtSecret);

  /** Public-to-authenticated hazard catalogue; raw evidence paths and uploader identifiers are not exposed. */
  app.get("/api/v1/incidents", requireSession, asyncRoute(async (req, res) => {
    const limit = boundedInteger(req.query.limit, 20, 1, 100);
    const offset = boundedInteger(req.query.offset, 0, 0, 100000);
    const latitude = optionalFinite(req.query.lat);
    const longitude = optionalFinite(req.query.lon);
    const radiusRaw = req.query.radiusM;
    const radiusM = boundedInteger(radiusRaw, 1000, 10, 5000);
    const coordinateError = validateCoordinates(latitude, longitude);
    if (coordinateError) {
      res.status(400).json({ error: "invalid_coordinates", message: coordinateError });
      return;
    }
    if (Number.isNaN(latitude) || Number.isNaN(longitude)) {
      res.status(400).json({ error: "invalid_coordinates", message: "Latitude and longitude must be numeric." });
      return;
    }
    if (radiusRaw !== undefined && (typeof radiusRaw !== "string" || !/^\d+$/.test(radiusRaw) || Number(radiusRaw) < 10 || Number(radiusRaw) > 5000)) {
      res.status(400).json({ error: "invalid_radius", message: "radiusM must be an integer between 10 and 5000 metres." });
      return;
    }

    const params: Array<string | number> = [];
    let locationPredicate = "";
    if (latitude !== null && longitude !== null) {
      params.push(latitude, longitude, radiusM);
      locationPredicate = `AND ST_DWithin(ri.geom, ST_SetSRID(ST_MakePoint($1::double precision, $2::double precision), 4326)::geography, $3::double precision)`;
    }
    const limitIndex = params.length + 1;
    const offsetIndex = params.length + 2;
    params.push(limit, offset);
    const result = await pool.query(
      `SELECT ri.id, ri.incident_code, ri.title, ri.description, ri.severity, ri.status,
              ri.latitude, ri.longitude, ri.location_accuracy_m, ri.location_source,
              ri.first_observed_at, ri.last_observed_at, ri.verified_at, ri.resolved_at,
              ri.detector_confidence, ri.model_version, ri.matching_method, ri.matching_confidence,
              ri.created_at, ri.updated_at,
              COUNT(s.id) FILTER (WHERE s.review_status <> 'rejected')::integer AS sighting_count,
              COUNT(*) FILTER (WHERE s.review_status = 'pending')::integer AS pending_sighting_count,
              MIN(ST_Distance(s.geom, ri.geom)) FILTER (WHERE s.geom IS NOT NULL AND s.review_status <> 'rejected') AS nearest_sighting_distance_m
       FROM road_incidents ri
       LEFT JOIN sightings s ON s.incident_id = ri.id
       WHERE ri.status <> 'rejected' ${locationPredicate}
       GROUP BY ri.id
       ORDER BY CASE ri.status WHEN 'candidate' THEN 0 WHEN 'reported' THEN 1 WHEN 'under_review' THEN 2 ELSE 3 END,
                ri.last_observed_at DESC
       LIMIT $${limitIndex} OFFSET $${offsetIndex}`,
      params,
    );
    res.json({ items: result.rows, pagination: { limit, offset, count: result.rows.length }, filters: { latitude, longitude, radiusM: latitude !== null && longitude !== null ? radiusM : null }, note: "Automatically created incidents remain candidates with unknown severity until human review. Counts describe linked sightings, not verified independent witnesses." });
  }));

  app.get("/api/v1/incidents/:id", requireSession, asyncRoute(async (req, res) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) {
      res.status(400).json({ error: "invalid_incident_id", message: "Incident ID must be a UUID." });
      return;
    }
    const result = await pool.query(
      `SELECT ri.id, ri.incident_code, ri.title, ri.description, ri.severity, ri.status,
              ri.latitude, ri.longitude, ri.location_accuracy_m, ri.location_source,
              ri.first_observed_at, ri.last_observed_at, ri.verified_at, ri.resolved_at,
              ri.detector_confidence, ri.model_version, ri.matching_method, ri.matching_confidence,
              ri.matching_details, ri.created_at, ri.updated_at,
              COUNT(s.id) FILTER (WHERE s.review_status <> 'rejected')::integer AS sighting_count,
              COUNT(*) FILTER (WHERE s.review_status = 'pending')::integer AS pending_sighting_count,
              COALESCE(jsonb_agg(jsonb_build_object(
                'id', s.id,
                'observedAt', s.observed_at,
                'mediaKind', s.media_kind,
                'locationSource', s.location_source,
                'reviewStatus', s.review_status,
                'matchStatus', s.match_status,
                'detectionCount', CASE WHEN (s.detection_summary->>'detectionCount') ~ '^[0-9]+$' THEN (s.detection_summary->>'detectionCount')::integer ELSE 0 END,
                'createdAt', s.created_at
              )) FILTER (WHERE s.id IS NOT NULL AND s.review_status <> 'rejected'), '[]'::jsonb) AS sightings
       FROM road_incidents ri
       LEFT JOIN sightings s ON s.incident_id = ri.id
       WHERE ri.id = $1 AND ri.status <> 'rejected'
       GROUP BY ri.id`,
      [req.params.id],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "incident_not_found", message: "The incident does not exist or is not available." });
      return;
    }
    res.json({ incident: result.rows[0], note: "Stored evidence and automatic match scores are not proof that a hazard is genuine. Human review is required." });
  }));

  // Reconciliation is deliberately restricted to platform administrators. It allows pre-Module-05
  // unmatched sightings to be processed after rollout without rewriting their original evidence.
  app.post("/api/v1/incidents/reconcile-unmatched", requireSession, allowRoles("platform_admin"), asyncRoute(async (req, res) => {
    const requested = req.body && typeof req.body === "object" ? (req.body as Record<string, unknown>).limit : undefined;
    const limit = typeof requested === "number" && Number.isInteger(requested) && requested >= 1 && requested <= 100 ? requested : 50;
    const client = await pool.connect();
    const results: Array<{ sightingId: string; kind: string; incidentId: string | null; reason: string }> = [];
    try {
      await client.query("BEGIN");
      const rows = await client.query<{ id: string }>(
        `SELECT id FROM sightings WHERE match_status = 'unmatched' AND incident_id IS NULL
         ORDER BY created_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit],
      );
      for (const row of rows.rows) {
        const match = await matchPersistedSighting(client, row.id);
        results.push({ sightingId: row.id, kind: match.kind, incidentId: match.incidentId, reason: match.reason });
      }
      await client.query("COMMIT");
      res.json({ processed: results.length, results, note: "This endpoint is platform-admin-only. It does not verify incidents or assign official severity." });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }));
}
