import type { PoolClient } from "pg";
import { assignIncidentByJurisdiction } from "./jurisdiction.js";
import { decideIncidentMatch, type MatchCandidate, type MatchDecision } from "./incident-matching.js";

type DbSighting = {
  id: string;
  incident_id: string | null;
  observed_at: Date | string;
  media_captured_at: Date | string | null;
  latitude: number | string | null;
  longitude: number | string | null;
  location_accuracy_m: number | string | null;
  location_source: string;
  location_observed_at: Date | string | null;
  detector_confidence: number | string | null;
  content_sha256: string | null;
  created_by: string | null;
  detection_summary: Record<string, unknown> | null;
  match_status: string;
};

type CandidateRow = {
  id: string;
  distance_m: number | string;
  time_gap_hours: number | string;
  exact_hash: boolean;
  class_overlap: boolean;
};

function finiteOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function asObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

function positiveDetectionCount(summary: Record<string, unknown>): number {
  const raw = summary.detectionCount;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

function detectedClasses(summary: Record<string, unknown>): string[] {
  const byClass = asObject(summary.byClass);
  return Object.entries(byClass)
    .filter(([, count]) => typeof count === "number" && Number.isFinite(count) && count > 0)
    .map(([name]) => name.trim().toLowerCase().slice(0, 80))
    .filter(Boolean)
    .slice(0, 30);
}

export type MatchingTimeInput = {
  location_source: string;
  observed_at: Date | string;
  media_captured_at: Date | string | null;
  location_observed_at: Date | string | null;
};

export function chooseMatchingObservationTime(sighting: MatchingTimeInput): string {
  // Device GPS is a current browser sample: do not replace its time with a historical photo EXIF date.
  // EXIF GPS may carry the actual location-fix timestamp; capture time is a fallback for that source.
  // A manual pin has no trustworthy observation timestamp, so use the report submission time.
  const value = sighting.location_source === "device_gps"
    ? (sighting.location_observed_at ?? sighting.observed_at)
    : sighting.location_source === "exif_gps"
      ? (sighting.location_observed_at ?? sighting.media_captured_at ?? sighting.observed_at)
      : sighting.observed_at;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date().toISOString();
}

function titleFor(summary: Record<string, unknown>): string {
  const classes = detectedClasses(summary);
  if (!classes.length) return "Road hazard candidate";
  const label = classes[0]!.split(/[_\s-]+/).filter(Boolean).map((part) => part[0]!.toUpperCase() + part.slice(1)).join(" ");
  return `Road hazard: ${label}`.slice(0, 180);
}

function modelVersionFor(summary: Record<string, unknown>): string | null {
  const model = asObject(summary.model);
  return typeof model.checkpointName === "string" ? model.checkpointName.slice(0, 160) : null;
}

async function updateDecision(client: PoolClient, sightingId: string, decision: MatchDecision, additional: Record<string, unknown> = {}): Promise<void> {
  await client.query(
    `UPDATE sightings
     SET match_status = $2,
         match_reason = $3,
         matching_confidence = $4,
         match_details = $5::jsonb
     WHERE id = $1`,
    [sightingId, decision.kind, decision.reason, decision.confidence, JSON.stringify({ algorithm: "roadsight-spatiotemporal-v1", ...additional, candidateSummaries: decision.candidateSummaries })],
  );
}

/**
 * Match an already inserted sighting inside the caller's transaction.
 * A transaction-level advisory lock serializes candidate creation to avoid most
 * duplicate-creation races while the app is in its early, low-volume phase.
 */
export async function matchPersistedSighting(client: PoolClient, sightingId: string): Promise<{
  kind: MatchDecision["kind"];
  reason: string;
  confidence: number | null;
  incidentId: string | null;
}> {
  const rowResult = await client.query<DbSighting>(
    `SELECT id, incident_id, observed_at, media_captured_at, latitude, longitude,
            location_accuracy_m, location_source, location_observed_at, detector_confidence,
            content_sha256, created_by, detection_summary, match_status
     FROM sightings WHERE id = $1 FOR UPDATE`,
    [sightingId],
  );
  const sighting = rowResult.rows[0];
  if (!sighting) throw new Error("Cannot match a sighting that does not exist.");
  if (sighting.incident_id) {
    return { kind: "match", reason: "already_linked_to_canonical_incident", confidence: null, incidentId: sighting.incident_id };
  }

  const latitude = finiteOrNull(sighting.latitude);
  const longitude = finiteOrNull(sighting.longitude);
  const summary = asObject(sighting.detection_summary);
  const detectionCount = positiveDetectionCount(summary);
  const hasLocation = latitude !== null && longitude !== null && sighting.location_source !== "unknown";
  if (!hasLocation || detectionCount <= 0) {
    const decision = decideIncidentMatch({ hasLocation, detectionCount, candidates: [] });
    await updateDecision(client, sighting.id, decision);
    return { kind: decision.kind, reason: decision.reason, confidence: decision.confidence, incidentId: null };
  }

  // Same lock key for all matching transactions: conservative and easy to audit.
  await client.query("SELECT pg_advisory_xact_lock(205, 5)");
  const eventTime = chooseMatchingObservationTime(sighting);
  const classes = detectedClasses(summary);
  const accuracy = finiteOrNull(sighting.location_accuracy_m);
  const candidatesResult = await client.query<CandidateRow>(
    `SELECT ri.id,
            ST_Distance(
              ri.geom,
              ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography
            ) AS distance_m,
            (ABS(EXTRACT(EPOCH FROM ($3::timestamptz - ri.last_observed_at))) / 3600.0) AS time_gap_hours,
            EXISTS (
              SELECT 1 FROM sightings same_media
              WHERE same_media.incident_id = ri.id
                AND same_media.id <> $5
                AND same_media.review_status <> 'rejected'
                AND btrim(same_media.content_sha256) = $4
            ) AS exact_hash,
            EXISTS (
              SELECT 1
              FROM sightings previous
              CROSS JOIN LATERAL jsonb_object_keys(COALESCE(previous.detection_summary->'byClass', '{}'::jsonb)) AS class_key(name)
              WHERE previous.incident_id = ri.id
                AND previous.id <> $5
                AND previous.review_status <> 'rejected'
                AND lower(class_key.name) = ANY($6::text[])
            ) AS class_overlap
     FROM road_incidents ri
     WHERE ri.status NOT IN ('resolved', 'rejected')
       AND ST_DWithin(
         ri.geom,
         ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography,
         200.0
       )
       AND (
         ABS(EXTRACT(EPOCH FROM ($3::timestamptz - ri.last_observed_at))) / 3600.0 <= 720
         OR EXISTS (
           SELECT 1 FROM sightings same_media
           WHERE same_media.incident_id = ri.id
             AND same_media.id <> $5
             AND same_media.review_status <> 'rejected'
             AND btrim(same_media.content_sha256) = $4
         )
       )
     ORDER BY distance_m ASC
     LIMIT 25`,
    [latitude, longitude, eventTime, (sighting.content_sha256 ?? "").trim(), sighting.id, classes],
  );

  const candidates: MatchCandidate[] = candidatesResult.rows.map((candidate) => ({
    incidentId: candidate.id,
    distanceM: Number(candidate.distance_m),
    timeGapHours: Number(candidate.time_gap_hours),
    exactHash: candidate.exact_hash === true,
    classOverlap: candidate.class_overlap === true,
  }));
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount, candidates });
  const detectionConfidence = finiteOrNull(sighting.detector_confidence);

  if (decision.kind === "match") {
    await client.query(
      `UPDATE road_incidents
       SET first_observed_at = LEAST(first_observed_at, $2::timestamptz),
           last_observed_at = GREATEST(last_observed_at, $2::timestamptz),
           detector_confidence = CASE
             WHEN $3::double precision IS NULL THEN detector_confidence
             WHEN detector_confidence IS NULL THEN $3::double precision
             ELSE GREATEST(detector_confidence, $3::double precision)
           END,
           updated_at = now(),
           matching_method = $4,
           matching_confidence = $5,
           matching_details = matching_details || $6::jsonb
       WHERE id = $1`,
      [decision.incidentId, eventTime, detectionConfidence, decision.reason, decision.confidence,
        JSON.stringify({ lastMatchedSightingId: sighting.id, lastMatchAt: new Date().toISOString() })],
    );
    await client.query(
      `UPDATE sightings SET incident_id = $2, match_status = 'matched', match_reason = $3,
              matching_confidence = $4, match_details = $5::jsonb
       WHERE id = $1`,
      [sighting.id, decision.incidentId, decision.reason, decision.confidence,
        JSON.stringify({ algorithm: "roadsight-spatiotemporal-v1", candidateSummaries: decision.candidateSummaries })],
    );
    return { kind: "match", reason: decision.reason, confidence: decision.confidence, incidentId: decision.incidentId };
  }

  if (decision.kind === "needs_review") {
    await updateDecision(client, sighting.id, decision, { candidateCount: candidates.length });
    return { kind: "needs_review", reason: decision.reason, confidence: decision.confidence, incidentId: null };
  }

  if (decision.kind !== "create_candidate") {
    await updateDecision(client, sighting.id, decision);
    return { kind: decision.kind, reason: decision.reason, confidence: decision.confidence, incidentId: null };
  }

  const incidentIdResult = await client.query<{ id: string }>("SELECT gen_random_uuid()::text AS id");
  const incidentId = incidentIdResult.rows[0]!.id;
  const dateTag = eventTime.slice(0, 10).replace(/-/g, "");
  const incidentCode = `RS-${dateTag}-${incidentId.slice(0, 8).toUpperCase()}`;
  const initialDetails = {
    algorithm: "roadsight-spatiotemporal-v1",
    createdFromSightingId: sighting.id,
    reason: decision.reason,
    detectorClasses: classes,
    note: "Automatically created candidate. Severity and authenticity require human review.",
  };
  await client.query(
    `INSERT INTO road_incidents (
       id, incident_code, title, description, severity, status, latitude, longitude,
       location_accuracy_m, location_source, location_observed_at, detector_confidence,
       model_version, first_observed_at, last_observed_at, created_by,
       matching_method, matching_confidence, matching_details
     ) VALUES (
       $1, $2, $3, $4, 'unknown', 'candidate', $5, $6, $7, $8, $9, $10,
       $11, $12::timestamptz, $12::timestamptz, $13, 'roadsight-spatiotemporal-v1', NULL, $14::jsonb
     )`,
    [incidentId, incidentCode, titleFor(summary),
      `Automatically created from sighting ${sighting.id}. Pending human validation; detector output does not determine official severity.`,
      latitude, longitude, accuracy, sighting.location_source, sighting.location_observed_at,
      detectionConfidence, modelVersionFor(summary), eventTime, sighting.created_by, JSON.stringify(initialDetails)],
  );
  await assignIncidentByJurisdiction(client, incidentId); // routes the new incident to the municipality whose boundary covers it (if any)
  await client.query(
    `UPDATE sightings SET incident_id = $2, match_status = 'created_candidate', match_reason = $3,
            matching_confidence = NULL, match_details = $4::jsonb
     WHERE id = $1`,
    [sighting.id, incidentId, decision.reason, JSON.stringify({ ...initialDetails, candidateSummaries: decision.candidateSummaries })],
  );
  return { kind: "create_candidate", reason: decision.reason, confidence: null, incidentId };
}
