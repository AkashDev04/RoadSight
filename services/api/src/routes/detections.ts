import { basename } from "node:path";
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";

type DetectionRouteConfig = { jwtSecret: string; mlServiceUrl: string };
type AsyncRoute = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncRoute): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch(next);
};

function envLimitMb(name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

const imageLimitMb = envLimitMb("MAX_IMAGE_MB", 20, 1, 100);
const videoLimitMb = envLimitMb("MAX_VIDEO_MB", 100, 1, 500);
const uploadLimits = (fileSize: number) => ({ fileSize: fileSize * 1024 * 1024, files: 1, fields: 0, parts: 1 });
const imageUpload = multer({ storage: multer.memoryStorage(), limits: uploadLimits(imageLimitMb) }).single("file");
const videoUpload = multer({ storage: multer.memoryStorage(), limits: uploadLimits(videoLimitMb) }).single("file");

const detectionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "upload_rate_limited", message: "Too many analysis requests. Wait 15 minutes and try again." },
});

function singleFileRequired(req: Request, res: Response): boolean {
  if (req.file?.buffer?.length) return true;
  res.status(400).json({ error: "file_required", message: "Attach one media file using the multipart field name 'file'." });
  return false;
}

async function forwardToMl(req: Request, res: Response, config: DetectionRouteConfig, kind: "image" | "video") {
  if (!singleFileRequired(req, res)) return;
  const file = req.file!;
  const url = new URL(`/predict/${kind}`, config.mlServiceUrl);
  const confidence = req.query.confidence;
  if (typeof confidence === "string" && confidence.length <= 16) url.searchParams.set("confidence", confidence);

  const form = new FormData();
  const safeName = basename(file.originalname || `upload.${kind === "image" ? "jpg" : "mp4"}`).slice(0, 180) || "upload";
  form.append("file", new Blob([new Uint8Array(file.buffer)], { type: file.mimetype || "application/octet-stream" }), safeName);

  const timeoutMs = envLimitMb("ML_REQUEST_TIMEOUT_MS", 180_000, 10_000, 600_000);
  let mlResponse: globalThis.Response;
  try {
    mlResponse = await fetch(url, { method: "POST", body: form, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      res.status(504).json({ error: "ml_service_timeout", message: "Media analysis took too long. Try a smaller file or shorter video." });
      return;
    }
    console.error("[roadsight-api] ML service proxy failed", error instanceof Error ? error.message : "unknown error");
    res.status(502).json({ error: "ml_service_unavailable", message: "The inference service could not be reached. Check its health and logs." });
    return;
  }

  const contentType = mlResponse.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    res.status(502).json({ error: "invalid_ml_response", message: "The inference service returned an unexpected response." });
    return;
  }
  const payload: unknown = await mlResponse.json().catch(() => ({ error: "invalid_ml_response", message: "The inference service returned invalid JSON." }));
  res.status(mlResponse.status).json(payload);
}

export function registerDetectionRoutes(app: Express, pool: Pool, config: DetectionRouteConfig): void {
  const requireSession = authenticate(pool, config.jwtSecret);
  app.post("/api/v1/detections/image", detectionLimiter, requireSession, imageUpload, asyncRoute((req, res) => forwardToMl(req, res, config, "image")));
  app.post("/api/v1/detections/video", detectionLimiter, requireSession, videoUpload, asyncRoute((req, res) => forwardToMl(req, res, config, "video")));
}
