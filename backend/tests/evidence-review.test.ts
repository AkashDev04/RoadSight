import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { sanitizeBoxes, sightingEvidencePath } from "../src/domain/evidence-review.js";

test("sanitizeBoxes keeps valid boxes, rounds, bounds count, drops junk", () => {
  const ok = { class_name: "Pothole", confidence: 0.87654, bbox_xyxy: { x1: 10.4, y1: 20.6, x2: 100, y2: 200 } };
  const out = sanitizeBoxes([ok, { class_name: "x", confidence: 2, bbox_xyxy: { x1: 0, y1: 0, x2: 1, y2: 1 } }, { nope: 1 }, ...Array(40).fill(ok)]);
  assert.equal(out.length, 18); assert.deepEqual(out[0], { n: "Pothole", c: 0.877, b: [10, 21, 100, 200] });
  assert.deepEqual(sanitizeBoxes(out)[0], out[0]); // idempotent on stored form
  assert.deepEqual(sanitizeBoxes("x"), []);
});
test("sightingEvidencePath resolves only inside the sightings folder", () => {
  const root = "/data/evidence";
  assert.equal(sightingEvidencePath("local://sightings/abc-123.jpg", root), resolve("/data/evidence/sightings/abc-123.jpg"));
  for (const bad of ["local://sightings/../secret.jpg", "local://sightings/a/b.jpg", "file:///etc/passwd", "local://repairs/x.jpg", "local://sightings/..%2fx", null, 5, "local://sightings/"]) assert.equal(sightingEvidencePath(bad, root), null);
});
