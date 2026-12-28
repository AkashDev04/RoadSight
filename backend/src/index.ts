import "dotenv/config";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import multer from "multer";
import cors from "cors";
import helmet from "helmet";
import { Pool } from "pg";
import { Redis } from "ioredis";
import { runMigrations } from "./migrations.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerDetectionRoutes } from "./routes/detections.js";
import { registerSightingRoutes } from "./routes/sightings.js";
import { LocationInputError } from "./domain/sighting-location.js";

const PORT = Number(process.env.PORT ?? 4000);
const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(",").map((v) => v.trim()).filter(Boolean);
const DATABASE_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const ML_SERVICE_URL = (process.env.ML_SERVICE_URL ?? "http://localhost:8000").replace(/\/$/, "");
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;
const REFRESH_COOKIE_SECURE = process.env.REFRESH_COOKIE_SECURE === "true";
if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");
if (!JWT_ACCESS_SECRET || JWT_ACCESS_SECRET.length < 32) {
  throw new Error("JWT_ACCESS_SECRET must be set to a random secret containing at least 32 characters. See Module 02 instructions.");
}

const pool = new Pool({ connectionString: DATABASE_URL, max: 10, connectionTimeoutMillis: 2500, idleTimeoutMillis: 30000 });
const redis = new Redis(REDIS_URL, {
  lazyConnect: true,
  connectTimeout: 2500,
  maxRetriesPerRequest: 1,
  retryStrategy: (attempt) => Math.min(attempt * 500, 3000),
});

const app = express();
app.disable("x-powered-by");
// Number of reverse proxies in front of the API (1 behind Caddy). Required for correct client IPs in rate limiting.
app.set("trust proxy", Number.parseInt(process.env.TRUST_PROXY ?? "0", 10) || 0);
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
// Boundary uploads can be large; everything else stays small.
const smallJson = express.json({ limit: "1mb" });
const boundaryJson = express.json({ limit: "12mb" });
app.use((req, res, next) => (req.method === "PUT" && req.path.startsWith("/api/v1/admin/jurisdictions/") ? boundaryJson(req, res, next) : smallJson(req, res, next)));

app.get("/", (_req: Request, res: Response) => res.json({ name: "RoadSight API", module: "08-final-integration" }));
app.get("/api/v1/health/live", (_req: Request, res: Response) => res.json({
  status: "alive", service: "roadsight-api", module: "08-final-integration", timestamp: new Date().toISOString(),
}));

async function checkDatabase() {
  const result = await pool.query("SELECT current_database() AS database, PostGIS_Version() AS postgis_version");
  return { status: "ok", database: result.rows[0]?.database, postgis: result.rows[0]?.postgis_version };
}
async function checkRedis() {
  const result = await redis.ping();
  if (result !== "PONG") throw new Error(`Unexpected Redis response: ${result}`);
  return { status: "ok" };
}
async function checkMlService() {
  const response = await fetch(`${ML_SERVICE_URL}/health/live`, { signal: AbortSignal.timeout(2500) });
  if (!response.ok) throw new Error(`ML service responded with HTTP ${response.status}`);
  const body = await response.json() as { service?: string; model_loaded?: boolean; load_state?: string };
  if (!body.model_loaded) {
    throw new Error(`ML service is live, but its detection model is not loaded (state: ${body.load_state ?? "unknown"}). Place a compatible YOLO checkpoint at services/ml-service/models/best.pt and restart the ML service.`);
  }
  return { status: "ok", service: body.service ?? "roadsight-ml-service",
    mode: "model_loaded", model_loaded: true };
}
app.get("/api/v1/health/ready", async (_req: Request, res: Response) => {
  const results = await Promise.allSettled([checkDatabase(), checkRedis(), checkMlService()]);
  const names = ["database", "redis", "ml_service"] as const;
  const services: Record<string, unknown> = {};
  let healthy = true;
  results.forEach((result, index) => {
    if (result.status === "fulfilled") services[names[index]] = result.value;
    else {
      healthy = false;
      services[names[index]] = { status: "error", message: result.reason instanceof Error ? result.reason.message : "Unknown dependency error" };
    }
  });
  res.status(healthy ? 200 : 503).json({
    status: healthy ? "healthy" : "degraded", module: "08-final-integration", timestamp: new Date().toISOString(),
    services, note: "Authenticated image/video detection is available only when a compatible YOLO checkpoint is loaded.",
  });
});
app.get("/api/v1/meta", (_req: Request, res: Response) => res.json({
  product: "RoadSight", module: "08-final-integration",
  roles: ["citizen", "authority", "contractor", "platform_admin"],
  locationSources: ["device_gps", "exif_gps", "manual_pin", "authority_pin", "unknown"],
  features: { authentication: "enabled", roleAuthorization: "enabled", organizationScoping: "enabled",
    realInference: "enabled_module_03", imageDetection: "enabled", sampledVideoDetection: "enabled",
    locationProvenance: "enabled_module_04", exifGpsExtraction: "images_only",
    persistentSightings: "enabled_module_04", spatialMatching: "enabled_module_05", canonicalIncidents: "enabled", duplicateMatching: "spatiotemporal_plus_exact_media_hash_and_detector_class_overlap", visualPerceptualHash: "not_implemented", driverMap: "enabled_module_07", routeAwareAlerts: "enabled", repeatAlertSuppression: "30_minutes", liveCameraDetection: "enabled_module_08", imageBoundingBoxOverlay: "enabled_module_08", sampledVideoOverlay: "enabled_module_08", recurrenceReview: "enabled_module_08", roleSpecificWorkspaces: "enabled_module_08" },
}));

registerAuthRoutes(app, pool, { jwtSecret: JWT_ACCESS_SECRET, refreshCookieSecure: REFRESH_COOKIE_SECURE, allowedOrigins });
registerDetectionRoutes(app, pool, { jwtSecret: JWT_ACCESS_SECRET, mlServiceUrl: ML_SERVICE_URL });
registerSightingRoutes(app, pool, { jwtSecret: JWT_ACCESS_SECRET });

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  // Avoid returning database errors, SQL, stack traces or secrets to clients.
  if (res.headersSent) return;
  if (error instanceof LocationInputError) {
    res.status(error.statusCode).json({ error: error.errorCode, message: error.message });
    return;
  }
  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === "LIMIT_FILE_SIZE";
    res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? "file_too_large" : "invalid_upload",
      message: tooLarge ? "The upload exceeds the configured file-size limit." : "Provide exactly one file in the multipart field named 'file'.",
    });
    return;
  }
  console.error("[roadsight-api] request failed", error instanceof Error ? error.message : "unknown error");
  res.status(500).json({ error: "internal_server_error", message: "The request could not be completed." });
};
app.use(errorHandler);

let server: ReturnType<typeof app.listen> | undefined;
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[roadsight-api] received ${signal}; shutting down`);
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

async function start() {
  await runMigrations(pool);
  server = app.listen(PORT, "0.0.0.0", () => console.log(`[roadsight-api] listening on :${PORT} (Module 08)`));
}
start().catch(async (error: unknown) => {
  console.error("[roadsight-api] startup failed", error instanceof Error ? error.message : "unknown error");
  await Promise.allSettled([pool.end()]);
  redis.disconnect();
  process.exit(1);
});
