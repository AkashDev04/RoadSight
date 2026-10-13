export const RECURRENCE_MINIMUM_GAP_HOURS = 72;
export const RECURRENCE_MAX_DISTANCE_METERS = 50;

export type RecurrenceCandidateInput = {
  incidentStatus: string;
  resolvedAt: Date | string | null;
  sightingObservedAt: Date | string;
  distanceMeters: number;
  detectionCount: number;
  locationAccuracyMeters?: number | null;
};

export type RecurrenceDecision =
  | { eligible: true; hoursAfterResolution: number; distanceMeters: number }
  | { eligible: false; reason: string };

/**
 * A candidate is only a review signal. It never verifies a hazard or reopens an incident by itself.
 */
export function assessRecurrenceCandidate(input: RecurrenceCandidateInput): RecurrenceDecision {
  if (input.incidentStatus !== "resolved") return { eligible: false, reason: "incident_not_resolved" };
  if (!input.resolvedAt) return { eligible: false, reason: "missing_resolution_time" };
  const resolved = input.resolvedAt instanceof Date ? input.resolvedAt.getTime() : Date.parse(input.resolvedAt);
  const observed = input.sightingObservedAt instanceof Date ? input.sightingObservedAt.getTime() : Date.parse(input.sightingObservedAt);
  if (!Number.isFinite(resolved) || !Number.isFinite(observed)) return { eligible: false, reason: "invalid_timestamp" };
  const hours = (observed - resolved) / 3_600_000;
  if (hours < RECURRENCE_MINIMUM_GAP_HOURS) return { eligible: false, reason: "too_soon_after_resolution" };
  if (!Number.isFinite(input.distanceMeters) || input.distanceMeters < 0 || input.distanceMeters > RECURRENCE_MAX_DISTANCE_METERS) {
    return { eligible: false, reason: "outside_location_tolerance" };
  }
  if (input.locationAccuracyMeters !== null && input.locationAccuracyMeters !== undefined
    && (!Number.isFinite(input.locationAccuracyMeters) || input.locationAccuracyMeters < 0 || input.locationAccuracyMeters > RECURRENCE_MAX_DISTANCE_METERS)) {
    return { eligible: false, reason: "location_accuracy_too_low" };
  }
  if (!Number.isInteger(input.detectionCount) || input.detectionCount <= 0) return { eligible: false, reason: "no_detection_evidence" };
  return { eligible: true, hoursAfterResolution: Math.round(hours * 100) / 100, distanceMeters: Math.round(input.distanceMeters * 10) / 10 };
}
