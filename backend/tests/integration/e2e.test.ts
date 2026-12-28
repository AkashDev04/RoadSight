/**
 * End-to-end tests against a REAL PostgreSQL/PostGIS database and the real API process.
 * Run with:  DATABASE_URL=postgresql://... npm run test:integration   (skipped when DATABASE_URL is not set)
 * WARNING: truncates the application tables of the database it is pointed at. Use a throwaway database.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import jwt from "jsonwebtoken";
import pg from "pg";
import { hashPassword } from "../../src/auth/security.js";

const DB = process.env.DATABASE_URL;
const skip = !DB;
const PORT = 4210, BASE = `http://127.0.0.1:${PORT}`, SECRET = "integration-secret-0123456789abcdef0123456789";
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
let server: ChildProcess; let pool: pg.Pool;

async function api<T = any>(path: string, o: { method?: string; token?: string; body?: unknown; form?: FormData } = {}): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = {};
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  const r = await fetch(BASE + path, { method: o.method ?? (o.body || o.form ? "POST" : "GET"), headers, body: o.form ?? (o.body !== undefined ? JSON.stringify(o.body) : undefined) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as T };
}
async function login(email: string, password: string) { const r = await api("/api/v1/auth/login", { body: { email, password } }); assert.equal(r.status, 200, JSON.stringify(r.body)); return { token: r.body.accessToken as string, user: r.body.user }; }
async function saveSighting(token: string, userId: string, lat: number, lng: number, mode: "manual_pin" | "live_camera" = "manual_pin") {
  const file = Buffer.concat([JPEG, randomBytes(8)]);
  const summary = { requestId: randomUUID(), status: "ok", detectionCount: 1, maxConfidence: 0.8, byClass: { Pothole: 1 }, confidenceThreshold: 0.25, model: { checkpointName: "best.pt", task: "detect", device: "cpu" }, input: { width: 1, height: 1 }, boxes: [{ n: "Pothole", c: 0.8, b: [0, 0, 1, 1] }] };
  const now = Date.now();
  const captureLocation = mode === "live_camera" ? { status: "verified", latitude: lat, longitude: lng, accuracyM: 8, gpsTimestamp: new Date(now - 2000).toISOString(), capturedAt: new Date(now).toISOString(), gpsAgeMs: 2000, source: "device_gps" } : undefined;
  const receipt = jwt.sign({ purpose: "roadsight_sighting_receipt", sha256: createHash("sha256").update(file).digest("hex"), mediaType: "image", detectionSummary: summary, ...(captureLocation ? { captureLocation } : {}) }, SECRET, { algorithm: "HS256", issuer: "roadsight-api", audience: "roadsight-sighting", subject: userId, expiresIn: "30m" });
  const form = new FormData();
  form.append("file", new Blob([file], { type: "image/jpeg" }), "p.jpg"); form.append("receipt", receipt); form.append("locationMode", mode); form.append("consentToStoreMedia", "true");
  if (mode === "manual_pin") { form.append("latitude", String(lat)); form.append("longitude", String(lng)); }
  return api("/api/v1/sightings/image", { token, form });
}

before(async () => {
  if (skip) return;
  pool = new pg.Pool({ connectionString: DB });
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], { env: { ...process.env, PORT: String(PORT), JWT_ACCESS_SECRET: SECRET, NODE_ENV: "development", ML_SERVICE_URL: "http://127.0.0.1:9", EVIDENCE_STORAGE_PATH: "/tmp/roadsight-it-evidence" }, stdio: ["ignore", "inherit", "inherit"] });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/api/v1/health/live`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 500)); }
  await pool.query("TRUNCATE app_notifications, audit_events, work_orders, sightings, road_incidents, refresh_sessions, app_users, organizations RESTART IDENTITY CASCADE");
});
after(async () => { server?.kill(); await pool?.end(); });

test("end to end: jurisdictions, strict visibility, assignment, status notifications", { skip, timeout: 120_000 }, async () => {
  // --- accounts: admin (direct insert, as the bootstrap script does) ---
  await pool.query("INSERT INTO app_users (email, display_name, password_hash, role) VALUES ('admin@example.com','Admin',$1,'platform_admin')", [await hashPassword("admin-pass-123")]);
  const admin = await login("admin@example.com", "admin-pass-123");

  // --- password policy: 8 characters minimum, weak passwords refused ---
  assert.equal((await api("/api/v1/auth/register", { body: { email: "short@example.com", displayName: "Short", password: "abc1234" } })).status, 400);
  assert.equal((await api("/api/v1/auth/register", { body: { email: "weak@example.com", displayName: "Weak", password: "password123" } })).status, 400);
  const reg = await api("/api/v1/auth/register", { body: { email: "asha@example.com", displayName: "Asha", password: "eightchr" } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  const asha = await login("asha@example.com", "eightchr");

  // --- two municipalities with circular boundaries ---
  const mk = async (name: string) => (await api("/api/v1/admin/organizations", { token: admin.token, body: { name, organizationType: "municipality" } })).body.organization.id as string;
  const kolhapur = await mk("Kolhapur Municipal Corporation"), sangli = await mk("Sangli Municipal Corporation");
  assert.equal((await api(`/api/v1/admin/jurisdictions/${kolhapur}`, { token: admin.token, method: "PUT", body: { mode: "circle", circle: { lat: 16.705, lng: 74.2433, radiusKm: 8 }, label: "Kolhapur" } })).status, 200);
  assert.equal((await api(`/api/v1/admin/jurisdictions/${sangli}`, { token: admin.token, method: "PUT", body: { mode: "circle", circle: { lat: 16.85, lng: 74.56, radiusKm: 8 } } })).status, 200);
  const mkAuth = async (email: string, org: string) => { const r = await api("/api/v1/admin/users", { token: admin.token, body: { email, displayName: email, password: "authority-pass", role: "authority", organizationId: org } }); assert.equal(r.status, 201, JSON.stringify(r.body)); return login(email, "authority-pass"); };
  const kAuth = await mkAuth("k@example.com", kolhapur), sAuth = await mkAuth("s@example.com", sangli);

  // --- lookup tells people who will receive the report ---
  assert.equal((await api("/api/v1/jurisdiction/lookup?lat=16.71&lng=74.25", { token: asha.token })).body.organization.name, "Kolhapur Municipal Corporation");
  assert.equal((await api("/api/v1/jurisdiction/lookup?lat=17.9&lng=75.9", { token: asha.token })).body.organization, null);

  // --- sightings are assigned by location ---
  const inK = await saveSighting(asha.token, asha.user.id, 16.71, 74.25, "live_camera");
  assert.equal(inK.status, 201, JSON.stringify(inK.body));
  const inS = await saveSighting(asha.token, asha.user.id, 16.86, 74.57);
  assert.equal(inS.status, 201, JSON.stringify(inS.body));
  const outside = await saveSighting(asha.token, asha.user.id, 17.9, 75.9);
  assert.equal(outside.status, 201, JSON.stringify(outside.body));

  const rows = (await pool.query("SELECT latitude, authority_organization_id AS org, assignment_method AS m FROM road_incidents ORDER BY latitude")).rows;
  assert.equal(rows.length, 3);
  assert.equal(rows.find((r) => r.latitude < 16.8).org, kolhapur);
  assert.equal(rows.find((r) => r.latitude > 16.8 && r.latitude < 17).org, sangli);
  assert.equal(rows.find((r) => r.latitude > 17).org, null);
  assert.ok(rows.filter((r) => r.org).every((r) => r.m === "jurisdiction"));

  // --- strict visibility: each authority sees only its own area ---
  const kBoard = (await api("/api/v1/workflows/board", { token: kAuth.token })).body.incidents as Array<{ id: string; latitude: number }>;
  const sBoard = (await api("/api/v1/workflows/board", { token: sAuth.token })).body.incidents as Array<{ id: string; latitude: number }>;
  assert.equal(kBoard.length, 1); assert.ok(kBoard[0].latitude < 16.8);
  assert.equal(sBoard.length, 1); assert.ok(sBoard[0].latitude > 16.8);
  assert.equal((await api(`/api/v1/incidents/${sBoard[0].id}`, { token: kAuth.token })).status, 404, "Kolhapur must not read Sangli's incident");
  assert.equal((await api(`/api/v1/incidents/${sBoard[0].id}/sightings`, { token: kAuth.token })).status, 404);
  assert.equal((await api(`/api/v1/incidents/${kBoard[0].id}/review`, { token: sAuth.token, body: { action: "verify", severity: "severe" } })).status >= 400, true, "Sangli must not review Kolhapur's incident");

  // --- authority is notified; outside-jurisdiction incident goes to the admin queue only ---
  const kNotifs = (await api("/api/v1/notifications?limit=10", { token: kAuth.token })).body.items as Array<{ title: string }>;
  assert.ok(kNotifs.some((n) => n.title.includes("New incident in your jurisdiction")));
  const un = (await api("/api/v1/admin/unassigned-incidents", { token: admin.token })).body.incidents as Array<{ id: string }>;
  assert.equal(un.length, 1);
  assert.equal((await api(`/api/v1/admin/incidents/${un[0].id}/assign`, { token: admin.token, body: { organizationId: sangli } })).status, 200);
  assert.equal(((await api("/api/v1/workflows/board", { token: sAuth.token })).body.incidents as unknown[]).length, 2);
  assert.equal((await api("/api/v1/admin/jurisdictions", { token: asha.token })).status, 403, "citizens cannot manage jurisdictions");

  // --- citizen sees status; reporter is notified when the authority verifies ---
  const mine = (await api("/api/v1/sightings?limit=10&offset=0", { token: asha.token })).body.items as Array<{ incident_status: string; authority_name: string | null }>;
  assert.equal(mine.length, 3); assert.ok(mine.every((m) => m.incident_status === "candidate"));
  assert.ok(mine.some((m) => m.authority_name === "Kolhapur Municipal Corporation"));
  const verify = await api(`/api/v1/incidents/${kBoard[0].id}/review`, { token: kAuth.token, body: { action: "verify", severity: "severe", notes: "Confirmed on site." } });
  assert.equal(verify.status, 200, JSON.stringify(verify.body));
  const aNotifs = (await api("/api/v1/notifications?limit=20", { token: asha.token })).body.items as Array<{ title: string }>;
  assert.ok(aNotifs.some((n) => n.title === "Your report was verified"), JSON.stringify(aNotifs.map((n) => n.title)));
  const after = (await api("/api/v1/sightings?limit=10&offset=0", { token: asha.token })).body.items as Array<{ incident_status: string; incident_severity: string }>;
  assert.ok(after.some((m) => m.incident_status === "verified" && m.incident_severity === "severe"));

  // --- late boundary: unassigned incidents inside a newly drawn boundary are assigned automatically ---
  const nowhere = await mk("Solapur Municipal Corporation");
  assert.equal((await api(`/api/v1/admin/jurisdictions/${nowhere}`, { token: admin.token, method: "PUT", body: { mode: "circle", circle: { lat: 17.9, lng: 75.9, radiusKm: 10 } } })).status, 200);
  const late = await saveSighting(asha.token, asha.user.id, 17.905, 75.905);
  assert.equal(late.status, 201);
  assert.equal((await pool.query("SELECT authority_organization_id AS o FROM road_incidents WHERE latitude > 17.9 AND latitude < 17.91")).rows[0].o, nowhere);
});
