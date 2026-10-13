import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import rateLimit from "express-rate-limit";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";
import {
  alertLevelForSeverity, DRIVER_VISIBLE_STATUSES, haversineMeters, parseBoundedInteger,
  parseGeoPoint, shouldSuppressAlert, type GeoPoint,
} from "../domain/driver-alerts.js";

type AsyncHandler = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncHandler): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch(next);
};

type HazardRow = {
  id: string;
  incident_code: string | null;
  title: string;
  severity: string;
  status: string;
  latitude: number;
  longitude: number;
  last_observed_at: string;
  updated_at: string;
  distance_m?: number | string;
  corridor_distance_m?: number | string;
  along_route_fraction?: number | string;
};
type HazardForClient = HazardRow & {
  alert_level: ReturnType<typeof alertLevelForSeverity>;
  alert_state?: "new" | "suppressed";
  suppression_until?: string | null;
};
type OsrmRouteResponse = {
  code?: string;
  routes?: Array<{
    distance?: number;
    duration?: number;
    geometry?: { type?: string; coordinates?: unknown };
  }>;
};

const DEFAULT_ROUTING_URL = "https://router.project-osrm.org";
const ROUTE_TIMEOUT_MS = 12_000;
const MAX_ROUTE_DISTANCE_M = 150_000;
const ALERT_SUPPRESSION_MINUTES = 30;
const ALLOWED_CORRIDOR_METERS = { minimum: 20, maximum: 250 };

function readPoint(value: unknown, label: string): GeoPoint {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new DriverRequestError(400, "invalid_coordinates", `${label} must include numeric latitude and longitude.`);
  }
  const row = value as Record<string, unknown>;
  const point = parseGeoPoint(row.latitude, row.longitude);
  if (!point) throw new DriverRequestError(400, "invalid_coordinates", `${label} coordinates are invalid; latitude must be -90..90 and longitude -180..180.`);
  return point;
}

function requestCoordinates(req: Request): GeoPoint {
  const point = parseGeoPoint(req.query.lat, req.query.lon);
  if (!point) throw new DriverRequestError(400, "invalid_coordinates", "Provide numeric lat and lon query parameters within their valid ranges.");
  return point;
}

function parseRadius(value: unknown, fallback: number, minimum: number, maximum: number, label: string): number {
  const parsed = parseBoundedInteger(value, fallback, minimum, maximum);
  if (parsed === null) throw new DriverRequestError(400, "invalid_distance", `${label} must be an integer between ${minimum} and ${maximum} metres.`);
  return parsed;
}

function activeStatusList(): string[] { return [...DRIVER_VISIBLE_STATUSES]; }

function asClientHazard(row: HazardRow): HazardForClient {
  return { ...row, alert_level: alertLevelForSeverity(row.severity) };
}

async function findNearbyHazards(pool: Pool, point: GeoPoint, radiusMeters: number, limit = 100): Promise<HazardForClient[]> {
  const result = await pool.query<HazardRow>(
    `SELECT ri.id, ri.incident_code, ri.title, ri.severity, ri.status, ri.latitude, ri.longitude,
            ri.last_observed_at, ri.updated_at,
            round(ST_Distance(
              ri.geom,
              ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography
            )::numeric, 1)::double precision AS distance_m
     FROM road_incidents ri
     WHERE ri.status = ANY($4::text[])
       AND ST_DWithin(
         ri.geom,
         ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography,
         $3::double precision
       )
     ORDER BY ST_Distance(
       ri.geom,
       ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography
     ) ASC
     LIMIT $5`,
    [point.latitude, point.longitude, radiusMeters, activeStatusList(), limit],
  );
  return result.rows.map(asClientHazard);
}

async function findRouteHazards(
  pool: Pool,
  geometry: { type: "LineString"; coordinates: number[][] },
  corridorMeters: number,
): Promise<HazardForClient[]> {
  const result = await pool.query<HazardRow>(
    `WITH route_line AS (
       SELECT ST_SetSRID(ST_GeomFromGeoJSON($1::text), 4326) AS geom
     )
     SELECT ri.id, ri.incident_code, ri.title, ri.severity, ri.status, ri.latitude, ri.longitude,
            ri.last_observed_at, ri.updated_at,
            round(ST_Distance(ri.geom, route_line.geom::geography)::numeric, 1)::double precision AS corridor_distance_m,
            ST_LineLocatePoint(route_line.geom,
              ST_SetSRID(ST_MakePoint(ri.longitude, ri.latitude), 4326)
            )::double precision AS along_route_fraction
     FROM road_incidents ri CROSS JOIN route_line
     WHERE ri.status = ANY($2::text[])
       AND ST_DWithin(ri.geom, route_line.geom::geography, $3::double precision)
     ORDER BY along_route_fraction ASC
     LIMIT 100`,
    [JSON.stringify(geometry), activeStatusList(), corridorMeters],
  );
  return result.rows.map(asClientHazard);
}

/** Record only incident alert timestamps. Never persist the location/route request itself. */
async function applyRepeatSuppression(pool: Pool, userId: string, hazards: HazardForClient[]): Promise<HazardForClient[]> {
  if (hazards.length === 0) return hazards;
  const client = await pool.connect();
  const resultHazards: HazardForClient[] = [];
  try {
    await client.query("BEGIN");
    for (const hazard of [...hazards].sort((a, b) => a.id.localeCompare(b.id))) {
      // Locks also serialize first-time inserts for the (user, incident) pair.
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [userId, hazard.id]);
      const prior = await client.query<{ suppression_until: string; alert_count: number }>(
        "SELECT suppression_until, alert_count FROM driver_alert_state WHERE user_id = $1 AND incident_id = $2 FOR UPDATE",
        [userId, hazard.id],
      );
      const now = new Date();
      if (prior.rowCount && shouldSuppressAlert(prior.rows[0]?.suppression_until, now)) {
        const updated = await client.query<{ suppression_until: string }>(
          `UPDATE driver_alert_state SET last_seen_at = now()
           WHERE user_id = $1 AND incident_id = $2 RETURNING suppression_until`,
          [userId, hazard.id],
        );
        resultHazards.push({ ...hazard, alert_state: "suppressed", suppression_until: updated.rows[0]?.suppression_until ?? null });
      } else if (prior.rowCount) {
        const updated = await client.query<{ suppression_until: string }>(
          `UPDATE driver_alert_state
           SET last_alerted_at = now(), last_seen_at = now(),
               suppression_until = now() + ($3::text || ' minutes')::interval,
               alert_count = alert_count + 1
           WHERE user_id = $1 AND incident_id = $2
           RETURNING suppression_until`,
          [userId, hazard.id, ALERT_SUPPRESSION_MINUTES],
        );
        resultHazards.push({ ...hazard, alert_state: "new", suppression_until: updated.rows[0]?.suppression_until ?? null });
      } else {
        const inserted = await client.query<{ suppression_until: string }>(
          `INSERT INTO driver_alert_state (user_id, incident_id, last_alerted_at, last_seen_at, suppression_until, alert_count)
           VALUES ($1, $2, now(), now(), now() + ($3::text || ' minutes')::interval, 1)
           RETURNING suppression_until`,
          [userId, hazard.id, ALERT_SUPPRESSION_MINUTES],
        );
        resultHazards.push({ ...hazard, alert_state: "new", suppression_until: inserted.rows[0]?.suppression_until ?? null });
      }
    }
    await client.query("COMMIT");
    return resultHazards;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function getRoutingBaseUrl(): URL {
  const raw = process.env.ROUTING_SERVICE_URL ?? DEFAULT_ROUTING_URL;
  let url: URL;
  try { url = new URL(raw); } catch { throw new DriverRequestError(503, "routing_provider_unconfigured", "ROUTING_SERVICE_URL must be a valid HTTP(S) base URL."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new DriverRequestError(503, "routing_provider_unconfigured", "ROUTING_SERVICE_URL must use HTTP or HTTPS.");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new DriverRequestError(503, "routing_provider_unconfigured", "ROUTING_SERVICE_URL must not include credentials, query parameters, or a fragment.");
  }
  return url;
}

async function requestDrivingRoute(start: GeoPoint, end: GeoPoint): Promise<{
  geometry: { type: "LineString"; coordinates: number[][] };
  distanceMeters: number;
  durationSeconds: number;
  provider: string;
  engine: string;
}> {
  const base = getRoutingBaseUrl();
  const path = `${base.toString().replace(/\/$/, "")}/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=full&geometries=geojson&steps=false`;
  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(path, { headers: { Accept: "application/json", "User-Agent": "RoadSight/0.7 (driver map route preview)" }, signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS) });
  } catch {
    throw new DriverRequestError(502, "routing_provider_unavailable", "The route provider could not be reached. Try again later or configure a reachable routing provider.");
  }
  if (!response.ok) throw new DriverRequestError(502, "routing_provider_error", `The route provider returned HTTP ${response.status}.`);
  let body: OsrmRouteResponse;
  try { body = await response.json() as OsrmRouteResponse; }
  catch { throw new DriverRequestError(502, "routing_provider_invalid_response", "The route provider returned an unreadable response."); }

  const route = body.routes?.[0];
  const geometry = route?.geometry;
  const coordinates = geometry?.coordinates;
  if (body.code !== "Ok" || !route || geometry?.type !== "LineString" || !Array.isArray(coordinates)
    || coordinates.length < 2 || coordinates.length > 20_000) {
    throw new DriverRequestError(422, "route_not_found", "No usable driving route was found for those coordinates.");
  }
  const validCoordinates = coordinates.every((pair: unknown) => Array.isArray(pair) && pair.length >= 2
    && typeof pair[0] === "number" && Number.isFinite(pair[0]) && pair[0] >= -180 && pair[0] <= 180
    && typeof pair[1] === "number" && Number.isFinite(pair[1]) && pair[1] >= -90 && pair[1] <= 90);
  const routeDistance = route.distance;
  const routeDuration = route.duration;
  if (!validCoordinates || typeof routeDistance !== "number" || !Number.isFinite(routeDistance)
    || typeof routeDuration !== "number" || !Number.isFinite(routeDuration)
    || routeDistance <= 0 || routeDuration < 0) {
    throw new DriverRequestError(502, "routing_provider_invalid_response", "The route provider returned invalid route geometry or measurements.");
  }
  return {
    geometry: { type: "LineString", coordinates: coordinates as number[][] },
    distanceMeters: routeDistance, durationSeconds: routeDuration, provider: base.host,
    engine: base.host.toLowerCase() === "router.project-osrm.org" ? "OSRM demo service" : "configured routing service",
  };
}

class DriverRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export function registerDriverRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const requireSession = authenticate(pool, jwtSecret);
  const nearbyAlertLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "driver_alert_rate_limited", message: "Too many nearby alert checks. Wait a minute and retry." } });
  const routeLimiter = rateLimit({ windowMs: 60_000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false,
    message: { error: "driver_route_rate_limited", message: "Too many route previews. Wait a minute and retry." } });

  app.get("/api/v1/driver/nearby", requireSession, asyncRoute(async (req, res) => {
    const point = requestCoordinates(req);
    const radiusMeters = parseRadius(req.query.radiusM, 1500, 50, 5000, "radiusM");
    const hazards = await findNearbyHazards(pool, point, radiusMeters);
    res.json({ hazards, filters: { radiusMeters }, note: "Only authority-reviewed active hazards are shown. This read-only endpoint does not save your coordinates or mark alerts as shown." });
  }));

  app.post("/api/v1/driver/nearby-alerts", requireSession, nearbyAlertLimiter, asyncRoute(async (req, res) => {
    const point = readPoint(req.body, "location");
    const radiusMeters = parseRadius(req.body?.radiusMeters, 1500, 50, 5000, "radiusMeters");
    const hazards = await findNearbyHazards(pool, point, radiusMeters);
    const alerts = await applyRepeatSuppression(pool, req.authUser!.id, hazards);
    res.json({ alerts, filters: { radiusMeters, suppressionMinutes: ALERT_SUPPRESSION_MINUTES },
      privacy: "Coordinates are used for this request only. RoadSight stores per-user incident alert timestamps, not your position." });
  }));

  app.post("/api/v1/driver/route-preview", requireSession, routeLimiter, asyncRoute(async (req, res) => {
    const start = readPoint(req.body?.start, "start");
    const end = readPoint(req.body?.end, "end");
    const straightLineDistance = haversineMeters(start, end);
    if (straightLineDistance < 30) throw new DriverRequestError(400, "route_endpoints_too_close", "Choose start and destination points at least 30 metres apart.");
    if (straightLineDistance > MAX_ROUTE_DISTANCE_M) throw new DriverRequestError(400, "route_too_long", "For this development route preview, choose a destination within 150 km of the start.");
    const corridorMeters = parseRadius(req.body?.corridorMeters, 75, ALLOWED_CORRIDOR_METERS.minimum, ALLOWED_CORRIDOR_METERS.maximum, "corridorMeters");
    const route = await requestDrivingRoute(start, end);
    const hazards = await findRouteHazards(pool, route.geometry, corridorMeters);
    const alerts = await applyRepeatSuppression(pool, req.authUser!.id, hazards);
    res.json({
      route: { geometry: route.geometry, distanceMeters: route.distanceMeters, durationSeconds: route.durationSeconds, provider: route.provider, engine: route.engine },
      alerts, filters: { corridorMeters, suppressionMinutes: ALERT_SUPPRESSION_MINUTES },
      privacy: "Start/destination coordinates are forwarded to the configured routing provider for directions. RoadSight does not store the route or coordinates; alert suppression stores incident IDs and timestamps only.",
    });
  }));

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof DriverRequestError) {
      res.status(error.status).json({ error: error.code, message: error.message });
      return;
    }
    next(error);
  });
}
