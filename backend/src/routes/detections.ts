import { createHash } from "node:crypto";
import { basename } from "node:path";
import jwt from "jsonwebtoken";
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";
import { parseCaptureLocation, type CaptureLocation } from "../domain/capture-location.js";
import { sanitizeBoxes } from "../domain/evidence-review.js";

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

// Live-camera frames use a dedicated limit, counted per signed-in user (not per IP, so phones behind one tunnel or proxy do not share it).
// 360/min = 6 frames per second sustained, enough for pipelined detection while still bounding abuse.
const cameraFrameLimiter = rateLimit({
  windowMs: 60_000,
  limit: 360,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  keyGenerator: (req) => req.authUser?.id ?? "anonymous",
  validate: { keyGeneratorIpFallback: false },
  message: { error: "camera_rate_limited", message: "Live camera analysis is temporarily rate limited. Pause briefly before resuming." },
});

/** Detection quality presets: input size and whether to also run sliced tiles (finds small, far potholes; slower). */
const QUALITY: Record<string, { imgsz: number; tiled: boolean }> = { fast: { imgsz: 640, tiled: false }, balanced: { imgsz: 800, tiled: false }, detail: { imgsz: 960, tiled: false }, max: { imgsz: 960, tiled: true } };

function singleFileRequired(req: Request, res: Response): boolean {
  if (req.file?.buffer?.length) return true;
  res.status(400).json({ error: "file_required", message: "Attach one media file using the multipart field name 'file'." });
  return false;
}

async function forwardToMl(req: Request, res: Response, config: DetectionRouteConfig, kind: "image" | "video", withLocation = false) {
  if (!singleFileRequired(req, res)) return;
  const file = req.file!;
  const url = new URL(`/predict/${kind}`, config.mlServiceUrl);
  const confidence = req.query.confidence;
  if (typeof confidence === "string" && confidence.length <= 16) url.searchParams.set("confidence", confidence);
  const preset = typeof req.query.quality === "string" ? QUALITY[req.query.quality] : undefined;
  if (kind === "image" && preset) { url.searchParams.set("imgsz", String(preset.imgsz)); if (preset.tiled) url.searchParams.set("tiled", "true"); }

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
  if (!mlResponse.ok) {
    res.status(mlResponse.status).json(payload);
    return;
  }

  // Module 04: issue a short-lived signed receipt so a later save can be bound
  // to this exact media digest and the server's inference response. The client
  // cannot edit the signed detection summary or substitute different media.
  const authenticatedUserId = req.authUser?.id;
  if (!authenticatedUserId || typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    res.status(502).json({ error: "invalid_ml_response", message: "The inference service returned an incomplete response." });
    return;
  }
  const result = payload as Record<string, unknown>;
  const requestId = result.request_id;
  const detectionCount = result.detection_count;
  const maxConfidence = result.max_confidence;
  const modelRaw = typeof result.model === "object" && result.model !== null ? result.model as Record<string, unknown> : {};
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    || typeof detectionCount !== "number" || !Number.isInteger(detectionCount) || detectionCount < 0
    || !(maxConfidence === null || (typeof maxConfidence === "number" && Number.isFinite(maxConfidence) && maxConfidence >= 0 && maxConfidence <= 1))) {
    res.status(502).json({ error: "invalid_ml_response", message: "The inference service returned an invalid detection summary." });
    return;
  }
  const inputRaw = typeof result.input === "object" && result.input !== null ? result.input as Record<string, unknown> : {};
  const inputSummary: Record<string, number> = {};
  const allowedInputKeys = kind === "image"
    ? ["width", "height", "size_bytes"]
    : ["duration_seconds", "fps", "frame_count", "size_bytes"];
  for (const key of allowedInputKeys) {
    const value = inputRaw[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) inputSummary[key] = value;
  }
  const byClassRaw = typeof result.by_class === "object" && result.by_class !== null && !Array.isArray(result.by_class)
    ? result.by_class as Record<string, unknown> : {};
  const byClass: Record<string, number> = {};
  for (const [name, count] of Object.entries(byClassRaw).slice(0, 30)) {
    if (typeof count === "number" && Number.isInteger(count) && count >= 0) byClass[name.slice(0, 80)] = count;
  }
  const samplingRaw = typeof result.sampling === "object" && result.sampling !== null ? result.sampling as Record<string, unknown> : {};
  const sampling: Record<string, number> = {};
  for (const key of ["configured_interval_seconds", "effective_interval_seconds", "sampled_frames", "max_frames"]) {
    const value = samplingRaw[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) sampling[key] = value;
  }
  const detectionSummary = {
    requestId,
    status: typeof result.status === "string" ? result.status.slice(0, 80) : "unknown",
    detectionCount,
    maxConfidence,
    byClass,
    ...(kind === "image" ? { boxes: sanitizeBoxes(result.detections) } : {}),
    confidenceThreshold: typeof result.confidence_threshold === "number" && Number.isFinite(result.confidence_threshold)
      ? Math.max(0.05, Math.min(0.95, result.confidence_threshold)) : null,
    model: {
      checkpointName: typeof modelRaw.checkpoint_name === "string" ? modelRaw.checkpoint_name.slice(0, 180) : null,
      task: typeof modelRaw.task === "string" ? modelRaw.task.slice(0, 40) : null,
      device: typeof modelRaw.device === "string" ? modelRaw.device.slice(0, 40) : null,
    },
    input: inputSummary,
    sampling,
    // Full boxes and per-frame payloads remain in the immediate UI response; the
    // persisted record keeps an intentionally compact, review-friendly summary.
  };
  const captureLocation: CaptureLocation | null = withLocation ? parseCaptureLocation(req.headers) : null;
  const receipt = jwt.sign({
    purpose: "roadsight_sighting_receipt",
    sha256: createHash("sha256").update(file.buffer).digest("hex"),
    mediaType: kind,
    detectionSummary,
    ...(captureLocation ? { captureLocation } : {}),
  }, config.jwtSecret, {
    algorithm: "HS256",
    issuer: "roadsight-api",
    audience: "roadsight-sighting",
    subject: authenticatedUserId,
    expiresIn: "30m",
  });
  res.status(mlResponse.status).json({ ...result, sighting_receipt: receipt, ...(captureLocation ? { capture_location: captureLocation } : {}) });
}

export function registerDetectionRoutes(app: Express, pool: Pool, config: DetectionRouteConfig): void {
  const requireSession = authenticate(pool, config.jwtSecret);
  app.post("/api/v1/detections/image", detectionLimiter, requireSession, imageUpload, asyncRoute((req, res) => forwardToMl(req, res, config, "image")));
  app.post("/api/v1/detections/video", detectionLimiter, requireSession, videoUpload, asyncRoute((req, res) => forwardToMl(req, res, config, "video")));
  app.post("/api/v1/detections/camera-frame", requireSession, cameraFrameLimiter, imageUpload,
    asyncRoute((req, res) => forwardToMl(req, res, config, "image", true)));
}
