/** Jurisdiction boundaries: pure GeoJSON validation, plus SQL helpers that auto-assign incidents to the covering municipality. */
export type Pos = [number, number];
export type MultiPolygon = { type: "MultiPolygon"; coordinates: Pos[][][] };
export type BoundaryResult = { ok: true; geometry: MultiPolygon; points: number } | { ok: false; message: string };
export const MAX_BOUNDARY_POINTS = 60_000;
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const bad = (message: string): BoundaryResult => ({ ok: false, message });

function ring(r: unknown): Pos[] | string {
  if (!Array.isArray(r) || r.length < 4) return "Each polygon ring needs at least 4 positions.";
  const out: Pos[] = [];
  for (const p of r) {
    if (!Array.isArray(p) || p.length < 2 || !fin(p[0]) || !fin(p[1]) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) return "A position is not a valid [longitude, latitude] pair.";
    out.push([p[0], p[1]]);
  }
  const a = out[0], b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]); // close open rings
  return out.length >= 4 ? out : "Each polygon ring needs at least 3 distinct positions.";
}
function polygon(coords: unknown): Pos[][] | string {
  if (!Array.isArray(coords) || coords.length < 1) return "A polygon needs at least an outer ring.";
  const rings: Pos[][] = [];
  for (const r of coords) { const x = ring(r); if (typeof x === "string") return x; rings.push(x); }
  return rings;
}

/** Accepts Polygon, MultiPolygon, Feature, or a FeatureCollection with exactly one feature. Always returns a MultiPolygon. */
export function normalizeBoundary(input: unknown): BoundaryResult {
  let g = input as { type?: string; coordinates?: unknown; geometry?: unknown; features?: unknown[] } | null;
  if (g && g.type === "FeatureCollection") { if (!Array.isArray(g.features) || g.features.length !== 1) return bad("Provide exactly one feature."); g = g.features[0] as typeof g; }
  if (g && g.type === "Feature") g = g.geometry as typeof g;
  if (!g || typeof g !== "object") return bad("Provide a GeoJSON Polygon or MultiPolygon.");
  const polys: unknown[] = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" && Array.isArray(g.coordinates) ? g.coordinates : [];
  if (polys.length === 0) return bad("Only Polygon and MultiPolygon boundaries are supported.");
  const coordinates: Pos[][][] = []; let points = 0;
  for (const p of polys) {
    const r = polygon(p); if (typeof r === "string") return bad(r);
    coordinates.push(r); points += r.reduce((n, x) => n + x.length, 0);
    if (points > MAX_BOUNDARY_POINTS) return bad(`The boundary has too many points (limit ${MAX_BOUNDARY_POINTS}). Simplify it first.`);
  }
  return { ok: true, geometry: { type: "MultiPolygon", coordinates }, points };
}

/** Circle approximated as a polygon: a quick fallback when no official boundary is available. */
export function circleBoundary(lat: number, lng: number, radiusKm: number, steps = 72): BoundaryResult {
  if (!fin(lat) || !fin(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return bad("Invalid centre point.");
  if (!fin(radiusKm) || radiusKm < 0.5 || radiusKm > 60) return bad("Radius must be between 0.5 and 60 km.");
  const ringPts: Pos[] = [];
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps;
    ringPts.push([lng + (radiusKm / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (radiusKm / 110.57) * Math.sin(a)]);
  }
  ringPts.push(ringPts[0]);
  return normalizeBoundary({ type: "Polygon", coordinates: [ringPts] });
}

type Q = { query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }> };

/** Assigns one unassigned incident to the municipality covering it. Returns the organization id, or null when outside every jurisdiction. */
export async function assignIncidentByJurisdiction(db: Q, incidentId: string): Promise<{ organizationId: string; incidentCode: string | null; title: string } | null> {
  const r = await db.query(
    `UPDATE road_incidents ri SET authority_organization_id = j.id, assignment_method = 'jurisdiction', assigned_at = now(), updated_at = now()
     FROM (SELECT find_jurisdiction(latitude, longitude) AS id FROM road_incidents WHERE id = $1) j
     WHERE ri.id = $1 AND ri.authority_organization_id IS NULL AND j.id IS NOT NULL
     RETURNING ri.authority_organization_id AS organization_id, ri.incident_code, ri.title`, [incidentId]);
  const row = r.rows[0];
  if (!row) return null;
  await notifyAuthorities(db, row.organization_id as string, incidentId, (row.incident_code as string | null) ?? null, String(row.title));
  return { organizationId: row.organization_id as string, incidentCode: (row.incident_code as string | null) ?? null, title: String(row.title) };
}

/** Assigns every still-unassigned (never manually or previously assigned) incident that now falls inside a jurisdiction. */
export async function assignAllUnassigned(db: Q, onlyOrganizationId?: string): Promise<number> {
  const r = await db.query(
    `WITH m AS (SELECT ri.id, find_jurisdiction(ri.latitude, ri.longitude) AS org FROM road_incidents ri WHERE ri.authority_organization_id IS NULL AND ri.status <> 'rejected'),
          u AS (UPDATE road_incidents ri SET authority_organization_id = m.org, assignment_method = 'jurisdiction', assigned_at = now(), updated_at = now()
                FROM m WHERE ri.id = m.id AND m.org IS NOT NULL AND ($1::uuid IS NULL OR m.org = $1::uuid)
                RETURNING ri.id, ri.incident_code, ri.title, ri.authority_organization_id AS org)
     SELECT * FROM u`, [onlyOrganizationId ?? null]);
  for (const row of r.rows) await notifyAuthorities(db, row.org as string, row.id as string, (row.incident_code as string | null) ?? null, String(row.title));
  return r.rows.length;
}

async function notifyAuthorities(db: Q, organizationId: string, incidentId: string, code: string | null, title: string): Promise<void> {
  await db.query(
    `INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
     SELECT u.id, u.organization_id, 'incident_assigned', 'road_incident', $2, 'New incident in your jurisdiction', $3, $4::jsonb
     FROM app_users u WHERE u.organization_id = $1 AND u.role = 'authority' AND u.is_active = TRUE`,
    [organizationId, incidentId, `${code ?? "A new incident"}: ${title}`.slice(0, 900), JSON.stringify({ incidentId, incidentCode: code })]);
}

/** Notify every person who reported evidence for this incident (reporter identity is never shown to authorities). */
export async function notifyReporters(db: Q, incidentId: string, title: string, message: string): Promise<void> {
  await db.query(
    `INSERT INTO app_notifications (recipient_user_id, organization_id, notification_type, entity_type, entity_id, title, message, payload)
     SELECT DISTINCT s.created_by, NULL::uuid, 'incident_status_update', 'road_incident', $5::uuid, $2, $3, $4::jsonb
     FROM sightings s JOIN app_users u ON u.id = s.created_by AND u.is_active = TRUE WHERE s.incident_id = $1::uuid AND s.created_by IS NOT NULL`,
    [incidentId, title.slice(0, 180), message.slice(0, 1000), JSON.stringify({ incidentId }), incidentId]);
}
