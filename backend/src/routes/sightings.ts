import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import exifr from "exifr";
import jwt, { type JwtPayload } from "jsonwebtoken";
import type { Express, Request, RequestHandler, Response } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import type { Pool } from "pg";
import { authenticate } from "../auth/middleware.js";
import { sanitizeBoxes, type StoredBox } from "../domain/evidence-review.js";
import { LocationInputError, selectLiveCameraLocation, selectSightingLocation, type ExifGps } from "../domain/sighting-location.js";
import { matchPersistedSighting } from "../domain/match-persisted-sighting.js";
import { registerIncidentRoutes } from "./incidents.js";
import { registerWorkflowRoutes } from "./workflows.js";
import { registerDriverRoutes } from "./driver.js";
import { registerRecurrenceRoutes } from "./recurrence.js";

type AsyncRoute = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncRoute): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch(next);
};

type DetectionSummary = {
  requestId: string;
  status: string;
  detectionCount: number;
  maxConfidence: number | null;
  byClass: Record<string, number>;
  confidenceThreshold: number | null;
  model: { checkpointName: string | null; task: string | null; device: string | null };
  input: Record<string, number>;
  sampling: Record<string, number>;
  boxes?: StoredBox[];
};

type ReceiptClaims = JwtPayload & {
  purpose?: unknown;
  sha256?: unknown;
  mediaType?: unknown;
  detectionSummary?: unknown;
};

type MetadataResult = {
  gps: ExifGps | null;
  mediaMetadata: Record<string, unknown>;
  capturedAt: string | null;
  captureTimeSource: "exif_datetime" | "unknown";
};

const MAX_IMAGE_MB = envInteger("MAX_IMAGE_MB", 20, 1, 100);
const MAX_VIDEO_MB = envInteger("MAX_VIDEO_MB", 100, 1, 500);
const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const videoExtensions = new Set([".mp4", ".mov", ".avi", ".mkv", ".webm"]);
const imageMimeByExtension: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp",
};
const videoMimeByExtension: Record<string, string> = {
  ".mp4": "video/mp4", ".mov": "video/quicktime", ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska", ".webm": "video/webm",
};

function envInteger(name: string, fallback: number, minimum: number, maximum: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isInteger(value) && value >= minimum && value <= maximum ? value : fallback;
}

function objectValue(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function safeOriginalFilename(filename: string): string {
  const leaf = path.basename(filename.replace(/\\/g, "/"));
  return leaf.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 180) || "uploaded-media";
}

function exifCaptureTimestamp(value: unknown, offsetValue: unknown): string | null {
  if (typeof value !== "string" || typeof offsetValue !== "string") return null;
  const offset = offsetValue.trim();
  if (!/^[+-](?:0\d|1\d|2[0-3]):[0-5]\d$/.test(offset)) return null;
  const match = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(value.trim());
  if (!match) return null;
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${offset}`;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function exifGpsTimestamp(dateValue: unknown, timeValue: unknown): string | null {
  if (typeof dateValue !== "string" || !Array.isArray(timeValue) || timeValue.length < 3) return null;
  const dateMatch = /^(\d{4}):(\d{2}):(\d{2})$/.exec(dateValue.trim());
  if (!dateMatch) return null;
  const [hour, minute, second] = timeValue.map((value) => Number(value));
  if (![hour, minute, second].every(Number.isFinite) || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second >= 61) return null;
  const milliseconds = Math.floor((second % 1) * 1000);
  const wholeSeconds = Math.floor(second);
  const iso = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(wholeSeconds).padStart(2, "0")}.${String(milliseconds).padStart(3, "0")}Z`;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

function finiteNumber(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

async function extractMediaMetadata(
  buffer: Buffer,
  mediaKind: "image" | "video",
  summary: DetectionSummary,
): Promise<MetadataResult> {
  if (mediaKind === "video") {
    return {
      gps: null,
      capturedAt: null,
      captureTimeSource: "unknown",
      mediaMetadata: {
        mediaKind: "video",
        durationSeconds: summary.input.duration_seconds ?? null,
        frameRate: summary.input.fps ?? null,
        sourceFrameCount: summary.input.frame_count ?? null,
        sampledFrameCount: summary.sampling.sampled_frames ?? null,
        embeddedGpsTrackParsed: false,
        metadataNote: "Module 04 records video technical metadata from the signed Module 03 inference receipt; video GPS telemetry parsing is not implemented. Select device GPS, manual coordinates, or unknown location explicitly.",
      },
    };
  }

  let parsed: Record<string, unknown> = {};
  let gpsCoordinates: { latitude?: number; longitude?: number } | undefined;
  try {
    const value = await exifr.parse(buffer, { reviveValues: false });
    parsed = objectValue(value) ?? {};
  } catch {
    // EXIF is optional: non-EXIF images can still be stored with another explicit location mode.
  }
  try {
    gpsCoordinates = await exifr.gps(buffer);
  } catch {
    gpsCoordinates = undefined;
  }

  const latitude = finiteNumber(gpsCoordinates?.latitude);
  const longitude = finiteNumber(gpsCoordinates?.longitude);
  const validGps = latitude !== null && longitude !== null
    && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180;
  const accuracyCandidate = finiteNumber(parsed.GPSHPositioningError);
  const accuracyM = accuracyCandidate !== null && accuracyCandidate >= 0 && accuracyCandidate <= 100000
    ? accuracyCandidate : null;
  const gpsObservedAt = exifGpsTimestamp(parsed.GPSDateStamp, parsed.GPSTimeStamp);
  const gps: ExifGps | null = validGps ? {
    latitude: latitude as number,
    longitude: longitude as number,
    accuracyM,
    gpsObservedAt,
  } : null;
  const captureTimeRaw = typeof parsed.DateTimeOriginal === "string"
    ? parsed.DateTimeOriginal.slice(0, 80)
    : typeof parsed.CreateDate === "string" ? parsed.CreateDate.slice(0, 80) : null;
  const captureOffset = typeof parsed.OffsetTimeOriginal === "string" ? parsed.OffsetTimeOriginal : null;
  const capturedAt = exifCaptureTimestamp(captureTimeRaw, captureOffset);
  const captureTimeTag = typeof parsed.DateTimeOriginal === "string" ? "DateTimeOriginal" : typeof parsed.CreateDate === "string" ? "CreateDate" : null;

  return {
    gps,
    capturedAt,
    captureTimeSource: capturedAt ? "exif_datetime" : "unknown",
    mediaMetadata: {
      mediaKind: "image",
      dimensions: {
        width: finiteNumber(summary.input.width),
        height: finiteNumber(summary.input.height),
      },
      exifExtractor: "exifr",
      embeddedGpsPresent: Boolean(gps),
      embeddedGpsTimestampPresent: Boolean(gpsObservedAt),
      embeddedGpsAccuracyPresent: accuracyM !== null,
      captureTimeTag,
      captureTimeRaw,
      captureTimeTimezoneOffsetPresent: Boolean(captureOffset && /^[+-](?:0\d|1\d|2[0-3]):[0-5]\d$/.test(captureOffset)),
      captureTimeStoredAsTimestamp: Boolean(capturedAt),
      captureTimeNote: capturedAt ? "EXIF capture time included an explicit UTC offset." : captureTimeRaw ? "EXIF capture time was found but was not normalized to a timestamp because an explicit UTC offset was unavailable or invalid." : "No supported EXIF capture time was found.",
    },
  };
}

function validateReceipt(receipt: unknown, jwtSecret: string, userId: string, mediaHash: string, expectedMediaKind: "image" | "video"): { summary: DetectionSummary; receiptPayload: ReceiptClaims } {
  if (typeof receipt !== "string" || receipt.length < 32 || receipt.length > 12000) {
    throw new LocationInputError(400, "invalid_detection_receipt", "Run detection again before saving this sighting. The signed detection receipt is missing or invalid.");
  }
  let decoded: string | JwtPayload;
  try {
    decoded = jwt.verify(receipt, jwtSecret, {
      algorithms: ["HS256"], issuer: "roadsight-api", audience: "roadsight-sighting",
    });
  } catch (error) {
    const expired = error instanceof jwt.TokenExpiredError;
    throw new LocationInputError(expired ? 409 : 400, expired ? "detection_receipt_expired" : "invalid_detection_receipt",
      expired ? "The detection receipt expired. Run detection again, then save the sighting." : "The detection receipt is invalid. Run detection again before saving.");
  }
  if (typeof decoded === "string") {
    throw new LocationInputError(400, "invalid_detection_receipt", "The detection receipt payload is invalid.");
  }
  const claims = decoded as ReceiptClaims;
  if (claims.purpose !== "roadsight_sighting_receipt" || claims.sub !== userId) {
    throw new LocationInputError(403, "detection_receipt_owner_mismatch", "This detection receipt does not belong to the signed-in account.");
  }
  if (claims.sha256 !== mediaHash) {
    throw new LocationInputError(422, "detection_media_mismatch", "The selected file differs from the file that was analyzed. Run detection again with this exact file.");
  }
  if (claims.mediaType !== expectedMediaKind) {
    throw new LocationInputError(400, "detection_media_type_mismatch", "The detection receipt media type does not match the selected file.");
  }
  const value = objectValue(claims.detectionSummary);
  if (!value || typeof value.requestId !== "string" || typeof value.detectionCount !== "number"
    || !(value.maxConfidence === null || typeof value.maxConfidence === "number")) {
    throw new LocationInputError(400, "invalid_detection_receipt", "The signed detection summary is incomplete.");
  }
  const model = objectValue(value.model) ?? {};
  const input = objectValue(value.input) ?? {};
  const sampling = objectValue(value.sampling) ?? {};
  const byClass = objectValue(value.byClass) ?? {};
  return {
    receiptPayload: claims,
    summary: {
      requestId: value.requestId,
      status: typeof value.status === "string" ? value.status : "unknown",
      detectionCount: value.detectionCount,
      maxConfidence: value.maxConfidence as number | null,
      byClass: Object.fromEntries(Object.entries(byClass).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isInteger(entry[1]) && entry[1] >= 0).slice(0, 30)),
      confidenceThreshold: typeof value.confidenceThreshold === "number" ? value.confidenceThreshold : null,
      model: {
        checkpointName: typeof model.checkpointName === "string" ? model.checkpointName : null,
        task: typeof model.task === "string" ? model.task : null,
        device: typeof model.device === "string" ? model.device : null,
      },
      input: Object.fromEntries(Object.entries(input).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])).slice(0, 8)),
      boxes: sanitizeBoxes(value.boxes),
      sampling: Object.fromEntries(Object.entries(sampling).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])).slice(0, 8)),
    },
  };
}

function expectedFileKind(filename: string, reportedMime: string): { kind: "image" | "video"; mime: string } {
  const extension = path.extname(filename.replace(/\\/g, "/")).toLowerCase();
  let mime: string | undefined;
  let kind: "image" | "video" | null = null;
  if (imageExtensions.has(extension)) { kind = "image"; mime = imageMimeByExtension[extension]; }
  else if (videoExtensions.has(extension)) { kind = "video"; mime = videoMimeByExtension[extension]; }
  if (!kind || !mime) throw new LocationInputError(415, "unsupported_media_type", "Use JPG, JPEG, PNG, WEBP images or MP4, MOV, AVI, MKV, WEBM videos.");
  const normalized = reportedMime.toLowerCase().split(";")[0].trim();
  if (normalized && normalized !== "application/octet-stream" && normalized !== mime) {
    throw new LocationInputError(415, "media_type_mismatch", "The filename extension and reported media type do not match.");
  }
  return { kind, mime };
}

function nonNegativeConfidence(value: number | null): number | null {
  return value !== null && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

export function registerSightingRoutes(app: Express, pool: Pool, config: { jwtSecret: string }): void {
  const requireSession = authenticate(pool, config.jwtSecret);
  const saveLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "sighting_rate_limited", message: "Too many sighting submissions. Wait 15 minutes and try again." },
  });
  const storage = multer.memoryStorage();
  // Separate route limits keep a maliciously large image from using the video limit.
  const imageUpload = multer({
    storage,
    limits: { fileSize: MAX_IMAGE_MB * 1024 * 1024, files: 1, fields: 8, parts: 10 },
  }).single("file");
  const videoUpload = multer({
    storage,
    limits: { fileSize: MAX_VIDEO_MB * 1024 * 1024, files: 1, fields: 8, parts: 10 },
  }).single("file");

  app.get("/api/v1/sightings", requireSession, asyncRoute(async (req, res) => {
    const limitValue = Number(req.query.limit ?? 20);
    const offsetValue = Number(req.query.offset ?? 0);
    const limit = Number.isInteger(limitValue) && limitValue >= 1 && limitValue <= 100 ? limitValue : 20;
    const offset = Number.isInteger(offsetValue) && offsetValue >= 0 && offsetValue <= 100000 ? offsetValue : 0;
    const user = req.authUser!;
    const result = await pool.query(
      `SELECT s.id, s.observed_at, s.media_captured_at, s.media_capture_time_source, s.latitude, s.longitude,
              s.location_accuracy_m, s.location_source, s.location_observed_at, s.location_provenance,
              s.media_kind, s.media_mime_type, s.media_size_bytes, s.media_original_filename, s.media_metadata,
              s.detector_confidence, s.detection_request_id, s.detection_summary, s.incident_id,
              s.match_status, s.match_reason, s.matching_confidence, s.match_details, s.review_status, s.created_at,
              ri.status AS incident_status, ri.incident_code, ri.severity AS incident_severity,
              ri.latitude AS incident_latitude, ri.longitude AS incident_longitude, ri.updated_at AS incident_updated_at,
              o.name AS authority_name, wo.status AS work_order_status
       FROM sightings s
       LEFT JOIN road_incidents ri ON ri.id = s.incident_id
       LEFT JOIN organizations o ON o.id = ri.authority_organization_id
       LEFT JOIN LATERAL (SELECT w.status FROM work_orders w WHERE w.incident_id = ri.id ORDER BY w.created_at DESC LIMIT 1) wo ON TRUE
       WHERE ($1::boolean = TRUE OR s.created_by = $2)
       ORDER BY s.created_at DESC
       LIMIT $3 OFFSET $4`,
      [user.role === "platform_admin", user.id, limit, offset],
    );
    res.json({ items: result.rows, pagination: { limit, offset, count: result.rows.length }, note: "Sightings remain pending review; a stored location does not establish authenticity or official severity." });
  }));

  const saveSighting = async (req: Request, res: Response, expectedMediaKind: "image" | "video"): Promise<void> => {
    const file = req.file;
    if (!file?.buffer?.length) {
      res.status(400).json({ error: "file_required", message: "Attach the same media file used by Run detection in the multipart field named 'file'." });
      return;
    }
    if (req.body?.consentToStoreMedia !== "true") {
      res.status(400).json({ error: "media_storage_consent_required", message: "Confirm that the media may be stored with this sighting." });
      return;
    }
    const { kind: mediaKind, mime: normalizedMime } = expectedFileKind(file.originalname, file.mimetype);
    if (mediaKind !== expectedMediaKind) {
      throw new LocationInputError(415, "media_route_mismatch", `Submit this file to the /api/v1/sightings/${mediaKind} endpoint.`);
    }
    const sizeLimitBytes = (mediaKind === "image" ? MAX_IMAGE_MB : MAX_VIDEO_MB) * 1024 * 1024;
    if (file.size > sizeLimitBytes) {
      res.status(413).json({ error: "file_too_large", message: `This ${mediaKind} exceeds the ${mediaKind === "image" ? MAX_IMAGE_MB : MAX_VIDEO_MB} MB limit.` });
      return;
    }
    const digest = createHash("sha256").update(file.buffer).digest("hex");
    const validated = validateReceipt(req.body?.receipt, config.jwtSecret, req.authUser!.id, digest, mediaKind);
    const metadata = await extractMediaMetadata(file.buffer, mediaKind, validated.summary);
    const location = req.body?.locationMode === "live_camera" && mediaKind === "image"
      ? selectLiveCameraLocation((validated.receiptPayload as Record<string, unknown>).captureLocation)
      : selectSightingLocation({
      mode: req.body?.locationMode,
      mediaKind,
      latitude: req.body?.latitude,
      longitude: req.body?.longitude,
      accuracyM: req.body?.accuracyM,
      locationObservedAt: req.body?.locationObservedAt,
    }, metadata.gps);

    const sightingId = randomUUID();
    const safeFilename = safeOriginalFilename(file.originalname);
    const extension = path.extname(safeFilename.replace(/\\/g, "/")).toLowerCase();
    const persistedFilename = `${sightingId}${extension}`;
    const rootDirectory = path.resolve(process.env.EVIDENCE_STORAGE_PATH || path.join(process.cwd(), "data", "evidence"));
    const evidenceDirectory = path.join(rootDirectory, "sightings");
    const temporaryPath = path.join(evidenceDirectory, `.staging-${sightingId}`);
    const finalPath = path.join(evidenceDirectory, persistedFilename);
    const evidenceUri = `local://sightings/${persistedFilename}`;
    const mediaMetadata = {
      ...metadata.mediaMetadata,
      originalFilename: safeFilename,
      sizeBytes: file.size,
      sha256: digest,
      normalizedMimeType: normalizedMime,
      exifGpsSelected: location.source === "exif_gps",
    };
    const detectionSummary = validated.summary;
    const client = await pool.connect();
    let finalFileWritten = false;
    try {
      await mkdir(evidenceDirectory, { recursive: true });
      await writeFile(temporaryPath, file.buffer, { flag: "wx", mode: 0o600 });
      await client.query("BEGIN");
      await rename(temporaryPath, finalPath);
      finalFileWritten = true;
      const insert = await client.query(
        `INSERT INTO sightings (
           id, incident_id, observed_at, latitude, longitude, location_accuracy_m, location_source,
           location_observed_at, detector_confidence, evidence_uri, content_sha256, created_by,
           review_status, location_provenance, media_kind, media_mime_type, media_size_bytes,
           media_original_filename, media_metadata, media_captured_at, media_capture_time_source,
           detection_request_id, detection_summary
         ) VALUES (
           $1, NULL, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10, 'pending', $11::jsonb,
           $12, $13, $14, $15, $16::jsonb, $17, $18, $19, $20::jsonb
         )
         RETURNING id, observed_at, media_captured_at, latitude, longitude, location_accuracy_m, location_source,
                   location_observed_at, location_provenance, media_kind, media_mime_type, media_size_bytes,
                   media_original_filename, media_metadata, detector_confidence, detection_request_id,
                   detection_summary, evidence_uri, review_status, created_at`,
        [
          sightingId,
          location.latitude,
          location.longitude,
          location.accuracyM,
          location.source,
          location.locationObservedAt,
          nonNegativeConfidence(detectionSummary.maxConfidence),
          evidenceUri,
          digest,
          req.authUser!.id,
          JSON.stringify(location.provenance),
          mediaKind,
          normalizedMime,
          file.size,
          safeFilename,
          JSON.stringify(mediaMetadata),
          metadata.capturedAt,
          metadata.captureTimeSource,
          detectionSummary.requestId,
          JSON.stringify(detectionSummary),
        ],
      );
      await client.query(
        `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
         SELECT $1, organization_id, 'sighting', $2, 'sighting.created', $3::jsonb
         FROM app_users WHERE id = $1`,
        [req.authUser!.id, sightingId, JSON.stringify({ locationSource: location.source, mediaKind, contentSha256: digest, detectionRequestId: detectionSummary.requestId })],
      );
      const matching = await matchPersistedSighting(client, sightingId);
      await client.query(
        `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
         SELECT $1, organization_id, 'sighting', $2, 'sighting.matching.completed', $3::jsonb
         FROM app_users WHERE id = $1`,
        [req.authUser!.id, sightingId, JSON.stringify({ disposition: matching.kind, reason: matching.reason, incidentId: matching.incidentId, confidence: matching.confidence })],
      );
      if (matching.kind === "create_candidate" && matching.incidentId) {
        await client.query(
          `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
           SELECT $1, organization_id, 'road_incident', $2, 'incident.candidate_created', $3::jsonb
           FROM app_users WHERE id = $1`,
          [req.authUser!.id, matching.incidentId, JSON.stringify({ sourceSightingId: sightingId, reason: matching.reason })],
        );
      }
      const saved = await client.query(
        `SELECT id, incident_id, observed_at, media_captured_at, latitude, longitude,
                location_accuracy_m, location_source, location_observed_at, location_provenance,
                media_kind, media_mime_type, media_size_bytes, media_original_filename, media_metadata,
                detector_confidence, detection_request_id, detection_summary, match_status,
                match_reason, matching_confidence, match_details, evidence_uri, review_status, created_at
         FROM sightings WHERE id = $1`, [sightingId],
      );
      await client.query("COMMIT");
      res.status(201).json({
        sighting: saved.rows[0],
        matching,
        metadata: {
          embeddedExifGpsPresent: Boolean(metadata.gps),
          captureTimeRaw: metadata.mediaMetadata.captureTimeRaw ?? null,
          captureTimeStoredAsTimestamp: Boolean(metadata.capturedAt),
          locationSource: location.source,
          requiresReview: true,
        },
        message: matching.kind === "match"
          ? "Sighting saved and linked to an existing canonical incident. The sighting remains pending human review."
          : matching.kind === "create_candidate"
            ? "Sighting saved and associated with a new canonical incident candidate. Severity remains unknown pending human review."
            : matching.kind === "needs_review"
              ? "Sighting saved. Multiple possible incidents were found, so no automatic merge was made; review is required."
              : matching.kind === "location_required"
                ? "Sighting saved without coordinates. It is marked for follow-up and was not assigned to a canonical incident."
                : "Sighting saved, but no positive detection was available to create a canonical road-hazard candidate.",
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      await unlink(temporaryPath).catch(() => undefined);
      if (finalFileWritten) await unlink(finalPath).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };

  app.post("/api/v1/sightings/image", requireSession, saveLimiter, imageUpload, asyncRoute((req, res) => saveSighting(req, res, "image")));
  app.post("/api/v1/sightings/video", requireSession, saveLimiter, videoUpload, asyncRoute((req, res) => saveSighting(req, res, "video")));

  // A detail endpoint respects the same ownership boundary as the history list.
  app.get("/api/v1/sightings/:id", requireSession, asyncRoute(async (req, res) => {
    const user = req.authUser!;
    const result = await pool.query(
      `SELECT id, observed_at, media_captured_at, media_capture_time_source, latitude, longitude,
              location_accuracy_m, location_source, location_observed_at, location_provenance,
              media_kind, media_mime_type, media_size_bytes, media_original_filename, media_metadata,
              detector_confidence, detection_request_id, detection_summary, incident_id,
              match_status, match_reason, matching_confidence, match_details, review_status, created_at
       FROM sightings WHERE id = $1 AND ($2::boolean = TRUE OR created_by = $3)`,
      [req.params.id, user.role === "platform_admin", user.id],
    );
    if (!result.rowCount) {
      res.status(404).json({ error: "sighting_not_found", message: "The sighting does not exist or is not accessible to this account." });
      return;
    }
    res.json({ sighting: result.rows[0] });
  }));

  // Register related incident-catalogue routes here to avoid replacing the user's
  // existing index.ts (which may contain environment-specific ioredis/type fixes).
  registerIncidentRoutes(app, pool, config.jwtSecret);
  registerWorkflowRoutes(app, pool, config.jwtSecret);
  registerDriverRoutes(app, pool, config.jwtSecret);
  registerRecurrenceRoutes(app, pool, config.jwtSecret);
}
