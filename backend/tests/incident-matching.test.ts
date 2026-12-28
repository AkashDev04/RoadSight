import test from "node:test";
import assert from "node:assert/strict";
import { decideIncidentMatch, type MatchCandidate } from "../src/domain/incident-matching.js";
import { chooseMatchingObservationTime } from "../src/domain/match-persisted-sighting.js";

const candidate = (overrides: Partial<MatchCandidate> = {}): MatchCandidate => ({
  incidentId: "incident-a",
  distanceM: 20,
  timeGapHours: 5,
  exactHash: false,
  classOverlap: true,
  ...overrides,
});

test("unknown coordinates never create or spatially match a canonical incident", () => {
  const decision = decideIncidentMatch({ hasLocation: false, detectionCount: 1, candidates: [candidate({ exactHash: true })] });
  assert.equal(decision.kind, "location_required");
});

test("zero detections never create a canonical road hazard", () => {
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount: 0, candidates: [] });
  assert.equal(decision.kind, "not_candidate");
});

test("nearby and recent sightings with a detector class overlap can match", () => {
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount: 2, candidates: [candidate()] });
  assert.equal(decision.kind, "match");
  if (decision.kind === "match") {
    assert.equal(decision.incidentId, "incident-a");
    assert.equal(decision.confidence, 0.88);
  }
});

test("exact media hash is strong only when the location is plausible", () => {
  const close = decideIncidentMatch({ hasLocation: true, detectionCount: 1, candidates: [candidate({ exactHash: true, distanceM: 90, classOverlap: false })] });
  assert.equal(close.kind, "match");
  const far = decideIncidentMatch({ hasLocation: true, detectionCount: 1, candidates: [candidate({ exactHash: true, distanceM: 101, classOverlap: false })] });
  assert.equal(far.kind, "create_candidate");
});

test("spatially close but old sightings do not auto-merge by class overlap alone", () => {
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount: 1, candidates: [candidate({ timeGapHours: 15 * 24 })] });
  assert.equal(decision.kind, "create_candidate");
});

test("two similarly scored incidents are flagged instead of silently choosing one", () => {
  const decision = decideIncidentMatch({
    hasLocation: true,
    detectionCount: 1,
    candidates: [candidate({ incidentId: "incident-a", distanceM: 12 }), candidate({ incidentId: "incident-b", distanceM: 18 })],
  });
  assert.equal(decision.kind, "needs_review");
  if (decision.kind === "needs_review") assert.equal(decision.candidateSummaries.length, 2);
});

test("class overlap beyond the short time window is not enough to merge", () => {
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount: 1, candidates: [candidate({ timeGapHours: 1000, distanceM: 12 })] });
  assert.equal(decision.kind, "create_candidate");
});

test("invalid candidate metrics are ignored safely", () => {
  const decision = decideIncidentMatch({ hasLocation: true, detectionCount: 1, candidates: [candidate({ distanceM: -1 }), candidate({ distanceM: Number.NaN })] });
  assert.equal(decision.kind, "create_candidate");
});


test("current device GPS time takes priority over an old photo capture timestamp", () => {
  const chosen = chooseMatchingObservationTime({
    location_source: "device_gps",
    observed_at: "2026-10-12T10:00:00.000Z",
    location_observed_at: "2026-10-12T09:59:00.000Z",
    media_captured_at: "2020-01-01T10:00:00.000Z",
  });
  assert.equal(chosen, "2026-10-12T09:59:00.000Z");
});

test("EXIF GPS uses its observed timestamp and falls back to capture time", () => {
  const chosen = chooseMatchingObservationTime({
    location_source: "exif_gps",
    observed_at: "2026-10-12T10:00:00.000Z",
    location_observed_at: null,
    media_captured_at: "2024-03-04T11:12:13.000Z",
  });
  assert.equal(chosen, "2024-03-04T11:12:13.000Z");
});

test("manual coordinate matching time uses report time rather than trusting media EXIF time", () => {
  const chosen = chooseMatchingObservationTime({
    location_source: "manual_pin",
    observed_at: "2026-10-12T10:00:00.000Z",
    location_observed_at: null,
    media_captured_at: "2020-01-01T10:00:00.000Z",
  });
  assert.equal(chosen, "2026-10-12T10:00:00.000Z");
});
