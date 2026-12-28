import assert from "node:assert/strict";
import test from "node:test";
import { parseCaptureLocation } from "../src/domain/capture-location.js";

const now = 1_800_000_000_000;
const h = (o: Partial<Record<string, string>> = {}) => ({
  "x-capture-lat": "16.705", "x-capture-lng": "74.2433", "x-capture-accuracy-m": "12",
  "x-capture-gps-ts": String(now - 3000), "x-capture-ts": String(now), ...o,
});

test("fresh, accurate fix is verified with provenance", () => {
  const r = parseCaptureLocation(h(), now);
  assert.equal(r.status, "verified");
  if (r.status === "verified") { assert.equal(r.gpsAgeMs, 3000); assert.equal(r.source, "device_gps"); }
});
test("missing headers are unverified, never defaulted", () => {
  assert.deepEqual(parseCaptureLocation({}, now), { status: "unverified", reason: "no_location" });
});
test("invalid values rejected (range, NaN, null island, zero accuracy)", () => {
  for (const o of [{ "x-capture-lat": "91" }, { "x-capture-lng": "abc" }, { "x-capture-accuracy-m": "0" },
    { "x-capture-lat": "0", "x-capture-lng": "0" }]) {
    assert.equal((parseCaptureLocation(h(o), now) as { reason: string }).reason, "invalid_values");
  }
});
test("stale and future GPS fixes rejected", () => {
  assert.equal((parseCaptureLocation(h({ "x-capture-gps-ts": String(now - 20_000) }), now) as { reason: string }).reason, "stale_fix");
  assert.equal((parseCaptureLocation(h({ "x-capture-gps-ts": String(now + 9_000) }), now) as { reason: string }).reason, "stale_fix");
});
test("poor accuracy and client clock far from server are unverified", () => {
  assert.equal((parseCaptureLocation(h({ "x-capture-accuracy-m": "80" }), now) as { reason: string }).reason, "inaccurate");
  assert.equal((parseCaptureLocation(h(), now + 600_000) as { reason: string }).reason, "clock_mismatch");
});
