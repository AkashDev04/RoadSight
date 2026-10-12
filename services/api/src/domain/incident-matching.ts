/** Conservative, pure matching policy. Database candidate retrieval remains PostGIS-backed. */

export type MatchCandidate = {
  incidentId: string;
  distanceM: number;
  timeGapHours: number;
  exactHash: boolean;
  classOverlap: boolean;
};

export type MatchDecision =
  | { kind: "location_required"; reason: string; confidence: null; candidateSummaries: Array<Record<string, unknown>> }
  | { kind: "not_candidate"; reason: string; confidence: null; candidateSummaries: Array<Record<string, unknown>> }
  | { kind: "needs_review"; reason: string; confidence: number; incidentId: null; candidateSummaries: Array<Record<string, unknown>> }
  | { kind: "match"; reason: string; confidence: number; incidentId: string; candidateSummaries: Array<Record<string, unknown>> }
  | { kind: "create_candidate"; reason: string; confidence: null; candidateSummaries: Array<Record<string, unknown>> };

export type MatchingInput = {
  hasLocation: boolean;
  detectionCount: number;
  candidates: MatchCandidate[];
};

const MAX_EXACT_HASH_DISTANCE_M = 100;
const CLASS_NEAR_DISTANCE_M = 45;
const CLASS_RECENT_DISTANCE_M = 80;
const CLASS_NEAR_MAX_HOURS = 14 * 24;
const CLASS_RECENT_MAX_HOURS = 48;
const AUTO_MATCH_MIN_CONFIDENCE = 0.82;
const AMBIGUITY_MARGIN = 0.05;

function safeCandidateSummary(candidate: MatchCandidate, score: number, reason: string): Record<string, unknown> {
  return {
    incidentId: candidate.incidentId,
    distanceM: Math.round(candidate.distanceM * 10) / 10,
    timeGapHours: Math.round(candidate.timeGapHours * 10) / 10,
    exactMediaHash: candidate.exactHash,
    detectorClassOverlap: candidate.classOverlap,
    confidence: score,
    reason,
  };
}

function scoreCandidate(candidate: MatchCandidate): { score: number; reason: string } | null {
  if (!Number.isFinite(candidate.distanceM) || candidate.distanceM < 0
    || !Number.isFinite(candidate.timeGapHours) || candidate.timeGapHours < 0) return null;

  // Identical bytes are a strong signal, but still require a geographically plausible match.
  if (candidate.exactHash && candidate.distanceM <= MAX_EXACT_HASH_DISTANCE_M) {
    return { score: 0.99, reason: "exact_media_hash_and_nearby_location" };
  }
  if (candidate.classOverlap && candidate.distanceM <= CLASS_NEAR_DISTANCE_M
    && candidate.timeGapHours <= CLASS_NEAR_MAX_HOURS) {
    return { score: 0.88, reason: "nearby_within_14_days_and_detector_class_overlap" };
  }
  if (candidate.classOverlap && candidate.distanceM <= CLASS_RECENT_DISTANCE_M
    && candidate.timeGapHours <= CLASS_RECENT_MAX_HOURS) {
    return { score: 0.83, reason: "nearby_recent_detector_class_overlap" };
  }
  return null;
}

/**
 * Choose an automatic match only when one candidate has enough supporting evidence.
 * Ties between similarly ranked candidates are explicitly held for human review.
 */
export function decideIncidentMatch(input: MatchingInput): MatchDecision {
  if (!input.hasLocation) {
    return { kind: "location_required", reason: "location_missing_no_spatial_match_attempted", confidence: null, candidateSummaries: [] };
  }
  if (!Number.isInteger(input.detectionCount) || input.detectionCount <= 0) {
    return { kind: "not_candidate", reason: "no_positive_detections_to_create_a_road_hazard_candidate", confidence: null, candidateSummaries: [] };
  }

  const scored = input.candidates
    .map((candidate) => {
      const score = scoreCandidate(candidate);
      return score ? { candidate, ...score } : null;
    })
    .filter((item): item is { candidate: MatchCandidate; score: number; reason: string } => item !== null)
    .sort((a, b) => b.score - a.score || a.candidate.distanceM - b.candidate.distanceM || a.candidate.incidentId.localeCompare(b.candidate.incidentId));

  if (scored.length === 0) {
    return { kind: "create_candidate", reason: "no_eligible_existing_incident_within_spatiotemporal_rules", confidence: null, candidateSummaries: [] };
  }

  const top = scored[0]!;
  const summaries = scored.slice(0, 5).map((item) => safeCandidateSummary(item.candidate, item.score, item.reason));
  const second = scored[1];
  if (second && top.score - second.score <= AMBIGUITY_MARGIN) {
    return {
      kind: "needs_review",
      reason: "multiple_similarly_scored_incidents_require_human_review",
      confidence: top.score,
      incidentId: null,
      candidateSummaries: summaries,
    };
  }
  if (top.score < AUTO_MATCH_MIN_CONFIDENCE) {
    return { kind: "create_candidate", reason: "candidate_evidence_below_automatic_match_threshold", confidence: null, candidateSummaries: summaries };
  }
  return {
    kind: "match",
    reason: top.reason,
    confidence: top.score,
    incidentId: top.candidate.incidentId,
    candidateSummaries: summaries,
  };
}
