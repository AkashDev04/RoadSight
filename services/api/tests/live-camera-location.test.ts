import assert from "node:assert/strict";
import test from "node:test";
import { selectLiveCameraLocation } from "../src/domain/sighting-location.js";

test("verified capture becomes device_gps with live-camera provenance", () => {
  const r = selectLiveCameraLocation({ status: "verified", latitude: 16.705, longitude: 74.2433, accuracyM: 9,
    gpsTimestamp: "2026-10-14T05:00:00.000Z", capturedAt: "2026-10-14T05:00:03.000Z", gpsAgeMs: 3000 });
  assert.equal(r.source, "device_gps");
  assert.equal(r.latitude, 16.705);
  assert.equal(r.provenance.captureWorkflow, "live_camera");
  assert.equal(r.provenance.serverValidated, true);
});
test("unverified capture is stored as unknown with a reason, never coordinates", () => {
  const r = selectLiveCameraLocation({ status: "unverified", reason: "stale_fix" });
  assert.equal(r.source, "unknown"); assert.equal(r.latitude, null); assert.equal(r.longitude, null);
  assert.equal(r.provenance.unverifiedReason, "stale_fix");
});
test("missing or malformed capture claim is unknown (client cannot inject coordinates)", () => {
  for (const bad of [undefined, null, "x", { status: "verified", latitude: "16" }]) {
    const r = selectLiveCameraLocation(bad);
    assert.equal(r.source, "unknown"); assert.equal(r.latitude, null);
  }
});
