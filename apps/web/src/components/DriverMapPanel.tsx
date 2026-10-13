import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  AlertTriangle, BellRing, CheckCircle2, Clock3, LocateFixed, MapPinned, Navigation,
  RefreshCw, Route, ShieldCheck, Signal, TriangleAlert,
} from "lucide-react";
import "./DriverMapPanel.css";

type Point = { latitude: number; longitude: number };
type Hazard = {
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
  alert_level: "high" | "medium" | "low" | "unassessed";
  alert_state?: "new" | "suppressed";
  suppression_until?: string | null;
};
type RouteData = {
  geometry: { type: "LineString"; coordinates: number[][] };
  distanceMeters: number;
  durationSeconds: number;
  provider: string;
  engine: string;
};
type Tile = { key: string; url: string; x: number; y: number };

const DEFAULT_RADIUS = 1500;
const MAP_WIDTH = 900;
const MAP_HEIGHT = 420;
const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112878;
const MAP_TILE_BASE_URL = (import.meta.env.VITE_MAP_TILE_BASE_URL ?? "https://tile.openstreetmap.org").replace(/\/$/, "");
const MAP_TILE_ATTRIBUTION = import.meta.env.VITE_MAP_TILE_ATTRIBUTION ?? "© OpenStreetMap contributors";
const MAP_ATTRIBUTION_URL = import.meta.env.VITE_MAP_ATTRIBUTION_URL ?? "https://www.openstreetmap.org/copyright";

function numeric(value: string): number | null {
  if (value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
function validPoint(latitude: string, longitude: string): Point | null {
  const lat = numeric(latitude); const lon = numeric(longitude);
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { latitude: lat, longitude: lon };
}
function project(point: Point, zoom: number): { x: number; y: number } {
  const latitude = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, point.latitude));
  const n = 2 ** zoom;
  const x = ((point.longitude + 180) / 360) * n * TILE_SIZE;
  const radians = latitude * Math.PI / 180;
  const y = (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2 * n * TILE_SIZE;
  return { x, y };
}
function routeZoom(distanceMeters: number): number {
  if (distanceMeters < 1200) return 15;
  if (distanceMeters < 3000) return 14;
  if (distanceMeters < 8000) return 13;
  if (distanceMeters < 20_000) return 12;
  if (distanceMeters < 50_000) return 11;
  if (distanceMeters < 100_000) return 10;
  return 9;
}
function formatDistance(value: unknown): string {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return "—";
  return number < 1000 ? `${Math.round(number)} m` : `${(number / 1000).toFixed(1)} km`;
}
function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
async function postJson<T>(path: string, accessToken: string, payload: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let body: unknown;
  try { body = await response.json(); } catch { body = null; }
  if (!response.ok) {
    const message = body && typeof body === "object" && "message" in body && typeof body.message === "string"
      ? body.message : `Request failed with HTTP ${response.status}.`;
    if (response.status === 401) throw new Error("Your session has expired. Sign in again, then retry.");
    throw new Error(message);
  }
  return body as T;
}

function DriverMap({ center, hazards, route, start, end, zoom }: {
  center: Point | null; hazards: Hazard[]; route: RouteData | null; start: Point | null; end: Point | null; zoom: number;
}) {
  const map = useMemo(() => {
    if (!center) return null;
    const centerWorld = project(center, zoom);
    const left = centerWorld.x - MAP_WIDTH / 2;
    const top = centerWorld.y - MAP_HEIGHT / 2;
    const tileXStart = Math.floor(left / TILE_SIZE);
    const tileXEnd = Math.floor((left + MAP_WIDTH) / TILE_SIZE);
    const tileYStart = Math.floor(top / TILE_SIZE);
    const tileYEnd = Math.floor((top + MAP_HEIGHT) / TILE_SIZE);
    const worldTiles = 2 ** zoom;
    const tiles: Tile[] = [];
    for (let y = tileYStart; y <= tileYEnd; y += 1) {
      if (y < 0 || y >= worldTiles) continue;
      for (let x = tileXStart; x <= tileXEnd; x += 1) {
        const wrappedX = ((x % worldTiles) + worldTiles) % worldTiles;
        tiles.push({ key: `${zoom}/${wrappedX}/${y}/${x}`, url: `${MAP_TILE_BASE_URL}/${zoom}/${wrappedX}/${y}.png`,
          x: x * TILE_SIZE - left, y: y * TILE_SIZE - top });
      }
    }
    const position = (point: Point) => {
      const world = project(point, zoom);
      return { x: world.x - left, y: world.y - top };
    };
    const routePath = route?.geometry.coordinates.map((coordinate, index) => {
      const pixel = position({ longitude: coordinate[0]!, latitude: coordinate[1]! });
      return `${index === 0 ? "M" : "L"}${pixel.x.toFixed(1)},${pixel.y.toFixed(1)}`;
    }).join(" ") ?? "";
    return { tiles, position, routePath };
  }, [center, zoom, route]);

  if (!center || !map) return <div className="driver-map-empty"><MapPinned size={25} /><strong>Map will appear here</strong><span>Use your location or enter coordinates, then load nearby hazards or preview a route.</span></div>;

  return <div className="driver-map-canvas">
    <svg viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="OpenStreetMap view with RoadSight hazards and optional route">
      <rect width={MAP_WIDTH} height={MAP_HEIGHT} fill="#e7e8e3" />
      {map.tiles.map((tile) => <image key={tile.key} href={tile.url} x={tile.x} y={tile.y} width={TILE_SIZE} height={TILE_SIZE} />)}
      {route && <path d={map.routePath} className="driver-route-line" />}
      {start && (() => { const p = map.position(start); return <g className="driver-route-origin"><circle cx={p.x} cy={p.y} r="8" /><text x={p.x + 11} y={p.y - 10}>Start</text></g>; })()}
      {end && route && (() => { const p = map.position(end); return <g className="driver-route-destination"><circle cx={p.x} cy={p.y} r="8" /><text x={p.x + 11} y={p.y - 10}>Destination</text></g>; })()}
      {hazards.map((hazard) => {
        const p = map.position({ latitude: hazard.latitude, longitude: hazard.longitude });
        return <g key={hazard.id} className={`driver-hazard-marker severity-${hazard.alert_level}`}>
          <circle cx={p.x} cy={p.y} r="10" /><circle cx={p.x} cy={p.y} r="3.5" />
          <title>{`${hazard.incident_code ?? "Hazard"} · ${hazard.severity} · ${hazard.status}`}</title>
        </g>;
      })}
    </svg>
    <a className="driver-map-attribution" href={MAP_ATTRIBUTION_URL} target="_blank" rel="noreferrer">{MAP_TILE_ATTRIBUTION}</a>
  </div>;
}

export default function DriverMapPanel({ accessToken }: { accessToken: string | null }) {
  const [startLatitude, setStartLatitude] = useState("");
  const [startLongitude, setStartLongitude] = useState("");
  const [endLatitude, setEndLatitude] = useState("");
  const [endLongitude, setEndLongitude] = useState("");
  const [radiusMeters, setRadiusMeters] = useState(String(DEFAULT_RADIUS));
  const [corridorMeters, setCorridorMeters] = useState("75");
  const [center, setCenter] = useState<Point | null>(null);
  const [route, setRoute] = useState<RouteData | null>(null);
  const [hazards, setHazards] = useState<Hazard[]>([]);
  const [zoom, setZoom] = useState(14);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [lastSearch, setLastSearch] = useState<"nearby" | "route" | null>(null);
  const [locationMessage, setLocationMessage] = useState("Device location is optional. Nothing is sent until you choose a nearby search or route preview.");

  const start = validPoint(startLatitude, startLongitude);
  const end = validPoint(endLatitude, endLongitude);
  const useMyLocation = () => {
    setError(""); setMessage("");
    if (!("geolocation" in navigator)) { setError("This browser does not provide geolocation. Enter start coordinates manually."); return; }
    setBusy(true); setLocationMessage("Waiting for browser permission and a location fix…");
    navigator.geolocation.getCurrentPosition((position) => {
      const point = { latitude: position.coords.latitude, longitude: position.coords.longitude };
      setStartLatitude(point.latitude.toFixed(6)); setStartLongitude(point.longitude.toFixed(6));
      setCenter(point); setRoute(null); setZoom(14);
      setLocationMessage(`Location acquired with reported accuracy of ±${Math.round(position.coords.accuracy)} m. It is still local until you submit a nearby search or route preview.`);
      setBusy(false);
    }, (geoError) => {
      const reason = geoError.code === 1 ? "Location permission was denied. Allow it in browser settings or enter coordinates manually."
        : geoError.code === 2 ? "A device location fix is unavailable. Enter coordinates manually."
          : "The location request timed out. Retry or enter coordinates manually.";
      setLocationMessage(reason); setError(reason); setBusy(false);
    }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  };

  const loadNearby = async () => {
    if (!accessToken) { setError("Sign in before loading driver alerts."); return; }
    if (!start) { setError("Enter a valid start latitude and longitude or use your location."); return; }
    const radius = numeric(radiusMeters);
    if (radius === null || !Number.isInteger(radius) || radius < 50 || radius > 5000) { setError("Nearby radius must be an integer between 50 and 5000 metres."); return; }
    setBusy(true); setError(""); setMessage(""); setRoute(null); setHazards([]);
    try {
      const result = await postJson<{ alerts: Hazard[]; filters: { suppressionMinutes: number } }>(
        "/api/v1/driver/nearby-alerts", accessToken, { ...start, radiusMeters: radius });
      setHazards(result.alerts); setCenter(start); setZoom(radius <= 800 ? 15 : radius <= 1800 ? 14 : radius <= 3500 ? 13 : 12); setLastSearch("nearby");
      const newCount = result.alerts.filter((hazard) => hazard.alert_state === "new").length;
      const suppressedCount = result.alerts.filter((hazard) => hazard.alert_state === "suppressed").length;
      setMessage(`${result.alerts.length} reviewed active hazard(s) within ${formatDistance(radius)}. ${newCount} new alert(s); ${suppressedCount} repeated alert(s) suppressed for ${result.filters.suppressionMinutes} minutes.`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Nearby search failed."); }
    finally { setBusy(false); }
  };

  const previewRoute = async () => {
    if (!accessToken) { setError("Sign in before requesting a route preview."); return; }
    if (!start || !end) { setError("Enter valid start and destination latitude/longitude coordinates."); return; }
    const corridor = numeric(corridorMeters);
    if (corridor === null || !Number.isInteger(corridor) || corridor < 20 || corridor > 250) { setError("Route hazard corridor must be 20–250 metres."); return; }
    setBusy(true); setError(""); setMessage(""); setRoute(null); setHazards([]);
    try {
      const result = await postJson<{ route: RouteData; alerts: Hazard[]; filters: { suppressionMinutes: number } }>(
        "/api/v1/driver/route-preview", accessToken, { start, end, corridorMeters: corridor });
      setRoute(result.route); setHazards(result.alerts); setLastSearch("route");
      setCenter({ latitude: (start.latitude + end.latitude) / 2, longitude: (start.longitude + end.longitude) / 2 });
      setZoom(routeZoom(result.route.distanceMeters));
      const newCount = result.alerts.filter((hazard) => hazard.alert_state === "new").length;
      const suppressedCount = result.alerts.filter((hazard) => hazard.alert_state === "suppressed").length;
      setMessage(`${formatDistance(result.route.distanceMeters)} driving route · about ${formatDuration(result.route.durationSeconds)} · ${result.alerts.length} reviewed hazard(s) within ${corridor} m of the route. ${newCount} new alert(s), ${suppressedCount} suppressed repeat(s).`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Route preview failed."); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    const refreshAfterWorkflow = () => {
      if (!accessToken || busy) return;
      if (lastSearch === "route") void previewRoute();
      else if (lastSearch === "nearby") void loadNearby();
    };
    window.addEventListener("roadsight:incident-updated", refreshAfterWorkflow);
    return () => window.removeEventListener("roadsight:incident-updated", refreshAfterWorkflow);
    // The listener intentionally refreshes the last selected search when incident state changes.
  }, [accessToken, busy, lastSearch, startLatitude, startLongitude, endLatitude, endLongitude, radiusMeters, corridorMeters]);

  return <section id="driver-map" className="panel driver-panel">
    <div className="panel-header"><div><div className="panel-title"><Navigation size={17} /> Driver map & alerts</div><div className="panel-subtitle">Authority-reviewed, active hazards near your location or planned drive</div></div><span className="driver-privacy-pill"><ShieldCheck size={13} /> OPT-IN LOCATION</span></div>
    {!accessToken ? <div className="driver-signin-gate"><ShieldCheck size={22} /><strong>Sign in to use driver alerts</strong><span>RoadSight shows reviewed active hazards. Your coordinates are used only when you submit a search or route preview.</span></div> : <>
      <div className="driver-controls">
        <div className="driver-coordinate-block"><div className="driver-control-title"><LocateFixed size={15} /> Start / current location</div>
          <div className="driver-coordinate-grid"><label>Latitude<input inputMode="decimal" value={startLatitude} onChange={(e: ChangeEvent<HTMLInputElement>) => setStartLatitude(e.target.value)} placeholder="e.g. 16.7050" /></label><label>Longitude<input inputMode="decimal" value={startLongitude} onChange={(e: ChangeEvent<HTMLInputElement>) => setStartLongitude(e.target.value)} placeholder="e.g. 74.2433" /></label></div>
          <button type="button" className="subtle-button driver-location-button" onClick={useMyLocation} disabled={busy}><LocateFixed size={14} /> Use my current location</button>
          <p className="driver-muted-note">{locationMessage}</p>
        </div>
        <div className="driver-coordinate-block"><div className="driver-control-title"><Route size={15} /> Destination (for route preview)</div>
          <div className="driver-coordinate-grid"><label>Latitude<input inputMode="decimal" value={endLatitude} onChange={(e: ChangeEvent<HTMLInputElement>) => setEndLatitude(e.target.value)} placeholder="Destination latitude" /></label><label>Longitude<input inputMode="decimal" value={endLongitude} onChange={(e: ChangeEvent<HTMLInputElement>) => setEndLongitude(e.target.value)} placeholder="Destination longitude" /></label></div>
          <div className="driver-option-row"><label>Nearby radius<select value={radiusMeters} onChange={(e: ChangeEvent<HTMLSelectElement>) => setRadiusMeters(e.target.value)}><option value="500">500 m</option><option value="1000">1 km</option><option value="1500">1.5 km</option><option value="3000">3 km</option><option value="5000">5 km</option></select></label><label>Route corridor<select value={corridorMeters} onChange={(e: ChangeEvent<HTMLSelectElement>) => setCorridorMeters(e.target.value)}><option value="25">25 m</option><option value="50">50 m</option><option value="75">75 m</option><option value="100">100 m</option><option value="150">150 m</option><option value="250">250 m</option></select></label></div>
        </div>
      </div>
      <div className="driver-action-row"><button type="button" className="primary-button" onClick={() => void loadNearby()} disabled={busy || !start}><Signal size={15} /> Find nearby alerts</button><button type="button" className="primary-button" onClick={() => void previewRoute()} disabled={busy || !start || !end}><Route size={15} /> Preview route & alerts</button><button type="button" className="subtle-button" onClick={() => { setHazards([]); setRoute(null); setCenter(start); setError(""); setMessage(""); }} disabled={busy}><RefreshCw size={14} /> Clear results</button></div>
      {error && <div className="driver-feedback error"><TriangleAlert size={16} /><span>{error}</span></div>}
      {message && <div className="driver-feedback success"><CheckCircle2 size={16} /><span>{message}</span></div>}
      <div className="driver-privacy-note"><ShieldCheck size={15} /><div><strong>Location and routing privacy</strong><span>{"Device location is requested only after you click the location button. Coordinates are sent only when you submit a search. Route previews forward start/destination coordinates to the configured routing provider; map-tile requests also reveal the viewed map area to the configured tile provider. RoadSight stores alert timestamps and incident IDs, not your route or location history."}</span></div></div>
      <DriverMap center={center} hazards={hazards} route={route} start={start} end={route ? end : null} zoom={zoom} />
      <div className="driver-map-legend"><span><i className="legend-dot high" /> Severe assessed hazard</span><span><i className="legend-dot medium" /> Moderate assessed hazard</span><span><i className="legend-dot low" /> Minor assessed hazard</span><span><i className="legend-dot unassessed" /> Severity unassessed</span><span><i className="legend-line" /> Planned drive</span></div>
      <div className="driver-hazard-heading"><div><strong>Route / nearby hazards</strong><span>Only reviewed active incidents are eligible; detector confidence never determines official severity.</span></div><span className="driver-count">{hazards.length}</span></div>
      {hazards.length === 0 ? <div className="driver-empty-list"><AlertTriangle size={19} /><span>No hazard alerts loaded. Search your current location or preview a route to check for active reviewed hazards.</span></div>
        : <div className="driver-hazard-list">{hazards.map((hazard) => <article key={hazard.id} className="driver-hazard-card">
          <div className={`driver-hazard-icon ${hazard.alert_level}`}><AlertTriangle size={17} /></div>
          <div className="driver-hazard-main"><div className="driver-hazard-title">{hazard.incident_code ?? `Hazard ${hazard.id.slice(0, 8)}`} <span className={`driver-severity ${hazard.alert_level}`}>{hazard.severity === "unknown" ? "severity unassessed" : hazard.severity}</span></div><div className="driver-hazard-subtitle">{hazard.title} · {hazard.status.replace(/_/g, " ")}</div><div className="driver-hazard-meta"><span><Clock3 size={12} /> Observed {new Date(hazard.last_observed_at).toLocaleString()}</span><span><MapPinned size={12} /> {route ? `${formatDistance(hazard.corridor_distance_m)} from route` : formatDistance(hazard.distance_m)}</span>{route && <span>Route position ~{Math.round(Number(hazard.along_route_fraction ?? 0) * 100)}%</span>}</div></div>
          <div className={`driver-alert-status ${hazard.alert_state ?? "info"}`}>{hazard.alert_state === "new" ? <><BellRing size={13} /> New alert</> : hazard.alert_state === "suppressed" ? <><CheckCircle2 size={13} /> Repeat suppressed</> : <><Signal size={13} /> Nearby</>}</div>
        </article>)}</div>}
      <div className="driver-panel-foot">Map tiles: {MAP_TILE_ATTRIBUTION}. {route ? `Driving route: ${route.provider} (${route.engine}; © OpenStreetMap contributors where applicable).` : "Route provider: configured service."} The public OSRM demo is best-effort, for development/testing only.</div>
    </>}
  </section>;
}
