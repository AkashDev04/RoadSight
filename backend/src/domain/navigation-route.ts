/** Validation/normalisation of routing-provider output and client geometry. Pure and unit-tested. */
export type NavStep = {
  type: string; modifier: string | null; name: string; distanceM: number; durationS: number;
  location: [number, number]; roundaboutExit: number | null;
};
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const validLngLat = (p: unknown): p is [number, number] => Array.isArray(p) && p.length >= 2 && finite(p[0]) && finite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;

export function parseOsrmSteps(route: unknown): NavStep[] {
  const legs = (route as { legs?: unknown } | null)?.legs;
  if (!Array.isArray(legs)) return [];
  const out: NavStep[] = [];
  for (const leg of legs) {
    const steps = (leg as { steps?: unknown } | null)?.steps;
    if (!Array.isArray(steps)) continue;
    for (const s of steps.slice(0, 2000)) {
      const m = (s as { maneuver?: Record<string, unknown> } | null)?.maneuver;
      const st = s as { name?: unknown; distance?: unknown; duration?: unknown };
      if (!m || typeof m.type !== "string" || !validLngLat(m.location) || !finite(st.distance) || !finite(st.duration) || st.distance < 0) continue;
      out.push({
        type: m.type.slice(0, 24), modifier: typeof m.modifier === "string" ? m.modifier.slice(0, 24) : null,
        name: typeof st.name === "string" ? st.name.slice(0, 80) : "", distanceM: Math.round(st.distance), durationS: Math.round(st.duration),
        location: [m.location[0], m.location[1]], roundaboutExit: finite(m.exit) ? Math.round(m.exit) : null,
      });
    }
  }
  return out;
}

export const MAX_CLIENT_ROUTE_POINTS = 3000;
/** Accepts a client polyline for corridor queries; returns null when unusable. */
export function parseClientLine(coords: unknown): number[][] | null {
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > MAX_CLIENT_ROUTE_POINTS) return null;
  return coords.every(validLngLat) ? (coords as number[][]).map((p) => [p[0], p[1]]) : null;
}

export type GeocodeHit = { label: string; latitude: number; longitude: number };
export function parseGeocode(body: unknown): GeocodeHit[] {
  if (!Array.isArray(body)) return [];
  const hits: GeocodeHit[] = [];
  for (const r of body.slice(0, 5)) {
    const row = r as { display_name?: unknown; lat?: unknown; lon?: unknown };
    const latitude = Number(row.lat), longitude = Number(row.lon);
    if (typeof row.display_name === "string" && Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)
      hits.push({ label: row.display_name.slice(0, 160), latitude, longitude });
  }
  return hits;
}
