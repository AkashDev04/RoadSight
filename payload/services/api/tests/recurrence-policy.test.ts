import test from "node:test";
import assert from "node:assert/strict";
import { assessRecurrenceCandidate } from "../src/domain/recurrence-policy.js";

const resolvedAt = "2026-01-01T00:00:00.000Z";
const base = {
  incidentStatus: "resolved",
  resolvedAt,
  sightingObservedAt: "2026-01-04T00:00:00.000Z",
  distanceMeters: 12,
  detectionCount: 1,
};

test("allows a recurrence candidate only after 72 hours with nearby positive evidence", () => {
  assert.deepEqual(assessRecurrenceCandidate(base), { eligible: true, hoursAfterResolution: 72, distanceMeters: 12 });
});
test("does not infer recurrence before the three-day window", () => {
  assert.deepEqual(assessRecurrenceCandidate({ ...base, sightingObservedAt: "2026-01-03T23:59:59.999Z" }), { eligible: false, reason: "too_soon_after_resolution" });
});
test("requires a resolved incident and a valid resolution timestamp", () => {
  assert.equal(assessRecurrenceCandidate({ ...base, incidentStatus: "in_progress" }).eligible, false);
  assert.equal(assessRecurrenceCandidate({ ...base, resolvedAt: null }).eligible, false);
});
test("rejects locations outside 50 metres and invalid distances", () => {
  assert.equal(assessRecurrenceCandidate({ ...base, distanceMeters: 50.01 }).eligible, false);
  assert.equal(assessRecurrenceCandidate({ ...base, distanceMeters: Number.NaN }).eligible, false);
});
test("requires positive detection evidence", () => {
  assert.equal(assessRecurrenceCandidate({ ...base, detectionCount: 0 }).eligible, false);
  assert.equal(assessRecurrenceCandidate({ ...base, detectionCount: -1 }).eligible, false);
});
test("invalid timestamps do not become recurrence candidates", () => {
  assert.equal(assessRecurrenceCandidate({ ...base, sightingObservedAt: "not-a-date" }).eligible, false);
});

test("rejects recurrence candidates when reported GPS accuracy exceeds the distance tolerance", () => {
  assert.deepEqual(assessRecurrenceCandidate({ ...base, locationAccuracyMeters: 50.01 }), { eligible: false, reason: "location_accuracy_too_low" });
  assert.equal(assessRecurrenceCandidate({ ...base, locationAccuracyMeters: 25 }).eligible, true);
});
