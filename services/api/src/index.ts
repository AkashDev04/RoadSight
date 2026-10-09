import "dotenv/config";
import express, { type Request, type Response } from "express";
import cors from "cors";
import helmet from "helmet";
import { Pool } from "pg";
import Redis from "ioredis";

const PORT = Number(process.env.PORT ?? 4000);
const allowedOrigins = (process.env.CORS_ORIGIN ?? "http://localhost:5173").split(",").map((v) => v.trim()).filter(Boolean);
const DATABASE_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const ML_SERVICE_URL = (process.env.ML_SERVICE_URL ?? "http://localhost:8000").replace(/\/$/, "");
if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");

const pool = new Pool({ connectionString: DATABASE_URL, max: 10, connectionTimeoutMillis: 2500, idleTimeoutMillis: 30000 });
const redis = new Redis(REDIS_URL, {
  lazyConnect: true,
  connectTimeout: 2500,
  maxRetriesPerRequest: 1,
  retryStrategy: (attempt) => Math.min(attempt * 500, 3000),
});

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: false }));
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req: Request, res: Response) => res.json({ name: "RoadSight API", module: "01-foundation" }));
app.get("/api/v1/health/live", (_req: Request, res: Response) => res.json({
  status: "alive", service: "roadsight-api", module: "01-foundation", timestamp: new Date().toISOString(),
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
  const body = await response.json() as { service?: string; model_loaded?: boolean };
  return { status: "ok", service: body.service ?? "roadsight-ml-service",
    mode: body.model_loaded ? "model_loaded" : "scaffold_only", model_loaded: Boolean(body.model_loaded) };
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
    status: healthy ? "healthy" : "degraded", module: "01-foundation", timestamp: new Date().toISOString(),
    services, note: "The ML service is scaffold-only in Module 01; model inference is not implemented yet.",
  });
});
app.get("/api/v1/meta", (_req: Request, res: Response) => res.json({
  product: "RoadSight", module: "01-foundation",
  rolesPlanned: ["citizen", "authority", "contractor", "platform_admin"],
  locationSources: ["device_gps", "exif_gps", "manual_pin", "authority_pin", "unknown"],
  features: { authentication: "planned_module_02", realInference: "planned_module_03",
    incidentIngestion: "planned_module_04", spatialMatching: "planned_module_05" },
}));

const server = app.listen(PORT, "0.0.0.0", () => console.log(`[roadsight-api] listening on :${PORT}`));
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[roadsight-api] received ${signal}; shutting down`);
  server.close();
  await Promise.allSettled([pool.end(), redis.quit()]);
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
