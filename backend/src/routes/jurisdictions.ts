import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { Pool } from "pg";
import { allowRoles, authenticate } from "../auth/middleware.js";
import { assignAllUnassigned, circleBoundary, normalizeBoundary, type BoundaryResult } from "../domain/jurisdiction.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wrap = (h: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next: NextFunction) => { void Promise.resolve(h(req, res)).catch(next); };
const MAX_AREA_KM2 = 20_000, MIN_AREA_KM2 = 0.05;
const SIMPLIFY = 0.0003; // degrees (~30 m) for map display only

export function registerJurisdictionRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const session = authenticate(pool, jwtSecret);
  const admin = [session, allowRoles("platform_admin")] as const;

  /** Which municipality handles this location? Used in the report flow so people know who will receive it. */
  app.get("/api/v1/jurisdiction/lookup", session, wrap(async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) { res.status(400).json({ error: "invalid_coordinates", message: "lat and lng are required." }); return; }
    const r = await pool.query("SELECT o.id, o.name FROM organizations o WHERE o.id = find_jurisdiction($1, $2)", [lat, lng]);
    res.json({ organization: r.rows[0] ?? null, note: r.rows[0] ? undefined : "No municipality boundary covers this location yet; reports here are reviewed by the platform team." });
  }));

  /** The caller's own municipality boundary, for map outlines. */
  app.get("/api/v1/jurisdictions/mine", session, allowRoles("authority"), wrap(async (req, res) => {
    const org = req.authUser!.organizationId;
    const r = await pool.query(
      `SELECT id, name, jurisdiction_label AS label, jurisdiction_source AS source, ST_Area(jurisdiction_geom::geography)/1e6 AS area_km2,
              ST_AsGeoJSON(ST_SimplifyPreserveTopology(jurisdiction_geom, ${SIMPLIFY}))::json AS geometry,
              ST_XMin(jurisdiction_geom) AS west, ST_YMin(jurisdiction_geom) AS south, ST_XMax(jurisdiction_geom) AS east, ST_YMax(jurisdiction_geom) AS north
       FROM organizations WHERE id = $1`, [org]);
    res.json({ jurisdiction: r.rows[0] && r.rows[0].geometry ? r.rows[0] : null });
  }));

  app.get("/api/v1/admin/jurisdictions", ...admin, wrap(async (_req, res) => {
    const r = await pool.query(
      `SELECT o.id, o.name, o.is_active, o.jurisdiction_label AS label, o.jurisdiction_source AS source, o.jurisdiction_updated_at AS updated_at,
              (o.jurisdiction_geom IS NOT NULL) AS has_boundary, ST_Area(o.jurisdiction_geom::geography)/1e6 AS area_km2,
              ST_AsGeoJSON(ST_SimplifyPreserveTopology(o.jurisdiction_geom, ${SIMPLIFY}))::json AS geometry,
              (SELECT count(*)::int FROM road_incidents ri WHERE ri.authority_organization_id = o.id) AS incident_count
       FROM organizations o WHERE o.organization_type = 'municipality' ORDER BY o.name`);
    const un = await pool.query("SELECT count(*)::int AS n FROM road_incidents WHERE authority_organization_id IS NULL AND status <> 'rejected'");
    res.json({ jurisdictions: r.rows, unassignedIncidents: un.rows[0]?.n ?? 0 });
  }));

  app.put("/api/v1/admin/jurisdictions/:orgId", ...admin, wrap(async (req, res) => {
    if (!UUID.test(req.params.orgId)) { res.status(400).json({ error: "invalid_organization_id", message: "Organization ID must be a UUID." }); return; }
    const b = (req.body ?? {}) as { mode?: string; geometry?: unknown; circle?: { lat?: number; lng?: number; radiusKm?: number }; label?: string; source?: string };
    let boundary: BoundaryResult; let source: string;
    if (b.mode === "circle") { boundary = circleBoundary(Number(b.circle?.lat), Number(b.circle?.lng), Number(b.circle?.radiusKm)); source = "circle"; }
    else { boundary = normalizeBoundary(b.geometry); source = ["osm_boundary", "drawn", "geojson_upload"].includes(String(b.source)) ? String(b.source) : "geojson_upload"; }
    if (!boundary.ok) { res.status(400).json({ error: "invalid_boundary", message: boundary.message }); return; }
    const label = typeof b.label === "string" ? b.label.trim().slice(0, 160) || null : null;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const u = await client.query(
        `UPDATE organizations SET jurisdiction_geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)), 3))::geometry(MultiPolygon, 4326),
                jurisdiction_label = $3, jurisdiction_source = $4, jurisdiction_updated_at = now()
         WHERE id = $1 AND organization_type = 'municipality' RETURNING ST_Area(jurisdiction_geom::geography)/1e6 AS area_km2`,
        [req.params.orgId, JSON.stringify(boundary.geometry), label, source]);
      const area = u.rows[0]?.area_km2 as number | undefined;
      if (area === undefined) { await client.query("ROLLBACK"); res.status(404).json({ error: "municipality_not_found", message: "Only municipalities can have a jurisdiction boundary." }); return; }
      if (!(area >= MIN_AREA_KM2) || area > MAX_AREA_KM2) { await client.query("ROLLBACK"); res.status(400).json({ error: "boundary_size", message: `The boundary covers ${area.toFixed(2)} km². It must be between ${MIN_AREA_KM2} and ${MAX_AREA_KM2} km².` }); return; }
      const assigned = await assignAllUnassigned(client, req.params.orgId);
      await client.query("INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details) VALUES ($1, $2, 'organization', $2, 'jurisdiction.updated', $3::jsonb)",
        [req.authUser!.id, req.params.orgId, JSON.stringify({ source, label, areaKm2: Math.round(area * 100) / 100, points: boundary.points, assignedIncidents: assigned })]);
      await client.query("COMMIT");
      res.json({ areaKm2: Math.round(area * 100) / 100, assignedIncidents: assigned, message: `Boundary saved (${area.toFixed(1)} km²). ${assigned} existing unassigned incident${assigned === 1 ? "" : "s"} inside it were assigned.` });
    } catch (e) { await client.query("ROLLBACK").catch(() => undefined); throw e; } finally { client.release(); }
  }));

  app.delete("/api/v1/admin/jurisdictions/:orgId", ...admin, wrap(async (req, res) => {
    if (!UUID.test(req.params.orgId)) { res.status(400).json({ error: "invalid_organization_id", message: "Organization ID must be a UUID." }); return; }
    await pool.query("UPDATE organizations SET jurisdiction_geom = NULL, jurisdiction_label = NULL, jurisdiction_source = NULL, jurisdiction_updated_at = now() WHERE id = $1", [req.params.orgId]);
    await pool.query("INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details) VALUES ($1, $2, 'organization', $2, 'jurisdiction.cleared', '{}'::jsonb)", [req.authUser!.id, req.params.orgId]);
    res.json({ message: "Boundary removed. Existing incidents keep their assignment; new ones here will be unassigned." });
  }));

  /** Official administrative boundaries from OpenStreetMap (Nominatim), previewed by the admin before saving. */
  app.get("/api/v1/admin/jurisdiction-search", ...admin, wrap(async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (q.length < 3 || q.length > 120) { res.status(400).json({ error: "invalid_query", message: "Search text must be 3 to 120 characters." }); return; }
    const base = (process.env.GEOCODER_URL ?? "https://nominatim.openstreetmap.org").replace(/\/$/, "");
    let rows: Array<{ display_name?: string; type?: string; category?: string; geojson?: unknown; boundingbox?: string[] }>;
    try {
      const r = await fetch(`${base}/search?format=jsonv2&limit=6&polygon_geojson=1&polygon_threshold=0.002&q=${encodeURIComponent(q)}`, { headers: { Accept: "application/json", "User-Agent": "RoadSight/1.0 (admin jurisdiction search)" }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(String(r.status));
      rows = (await r.json()) as typeof rows;
    } catch { res.status(502).json({ error: "geocoder_unavailable", message: "Boundary search is unavailable right now. Draw the boundary on the map or use a circle instead." }); return; }
    const results = rows.map((x) => ({ label: String(x.display_name ?? "").slice(0, 200), kind: `${x.category ?? ""}/${x.type ?? ""}`, boundary: normalizeBoundary(x.geojson) }))
      .filter((x) => x.boundary.ok).map((x) => ({ label: x.label, kind: x.kind, points: (x.boundary as { points: number }).points, geometry: (x.boundary as { geometry: unknown }).geometry }));
    res.json({ results, attribution: "Boundary data © OpenStreetMap contributors (ODbL)" });
  }));

  app.get("/api/v1/admin/unassigned-incidents", ...admin, wrap(async (_req, res) => {
    const r = await pool.query("SELECT id, incident_code, title, status, latitude, longitude, created_at FROM road_incidents WHERE authority_organization_id IS NULL AND status <> 'rejected' ORDER BY created_at DESC LIMIT 500");
    res.json({ incidents: r.rows });
  }));

  app.post("/api/v1/admin/jurisdictions/reassign", ...admin, wrap(async (_req, res) => {
    const n = await assignAllUnassigned(pool);
    res.json({ assigned: n, message: `${n} unassigned incident${n === 1 ? "" : "s"} assigned by jurisdiction.` });
  }));

  app.post("/api/v1/admin/incidents/:id/assign", ...admin, wrap(async (req, res) => {
    const org = (req.body as { organizationId?: string })?.organizationId;
    if (!UUID.test(req.params.id) || typeof org !== "string" || !UUID.test(org)) { res.status(400).json({ error: "invalid_request", message: "Incident ID and organizationId must be UUIDs." }); return; }
    const m = await pool.query("SELECT 1 FROM organizations WHERE id = $1 AND organization_type = 'municipality' AND is_active = TRUE", [org]);
    if (!m.rows[0]) { res.status(400).json({ error: "invalid_organization", message: "Choose an active municipality." }); return; }
    const r = await pool.query("UPDATE road_incidents SET authority_organization_id = $2, assignment_method = 'manual', assigned_at = now(), updated_at = now() WHERE id = $1 RETURNING id, incident_code, title", [req.params.id, org]);
    if (!r.rows[0]) { res.status(404).json({ error: "incident_not_found", message: "The incident does not exist." }); return; }
    await pool.query("INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details) VALUES ($1, $2, 'incident', $3, 'incident.assigned_manually', '{}'::jsonb)", [req.authUser!.id, org, req.params.id]);
    await pool.query(`INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
       SELECT u.id, u.organization_id, 'incident_assigned', 'road_incident', $2, 'Incident assigned to your municipality', $3, '{}'::jsonb FROM app_users u WHERE u.organization_id = $1 AND u.role = 'authority' AND u.is_active = TRUE`,
      [org, req.params.id, `${r.rows[0].incident_code ?? "Incident"}: ${r.rows[0].title}`.slice(0, 900)]);
    res.json({ message: "Incident assigned." });
  }));
}
