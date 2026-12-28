import assert from "node:assert/strict";
import test from "node:test";
import { circleBoundary, MAX_BOUNDARY_POINTS, normalizeBoundary } from "../src/domain/jurisdiction.js";

const sq = [[74, 16], [74.1, 16], [74.1, 16.1], [74, 16.1], [74, 16]];
test("Polygon, Feature and single-feature collections normalise to MultiPolygon", () => {
  for (const input of [{ type: "Polygon", coordinates: [sq] }, { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [sq] } }, { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [sq] } }] }]) {
    const r = normalizeBoundary(input); assert.ok(r.ok); if (r.ok) { assert.equal(r.geometry.type, "MultiPolygon"); assert.equal(r.points, 5); }
  }
});
test("open rings are closed; invalid input is rejected with a reason", () => {
  const open = normalizeBoundary({ type: "Polygon", coordinates: [sq.slice(0, 4)] }); assert.ok(open.ok);
  for (const bad of [null, "x", { type: "Point", coordinates: [1, 2] }, { type: "Polygon", coordinates: [[[1, 2], [3, 4]]] }, { type: "Polygon", coordinates: [[[200, 0], [1, 1], [2, 2], [200, 0]]] }, { type: "FeatureCollection", features: [] }]) assert.equal(normalizeBoundary(bad).ok, false);
});
test("oversized boundaries are refused", () => {
  const big = Array.from({ length: MAX_BOUNDARY_POINTS + 10 }, (_, i) => [74 + (i % 100) * 1e-4, 16 + Math.floor(i / 100) * 1e-4]);
  assert.equal(normalizeBoundary({ type: "Polygon", coordinates: [big] }).ok, false);
});
test("circle boundary has the right size and rejects silly radii", () => {
  const c = circleBoundary(16.7, 74.24, 10); assert.ok(c.ok);
  if (c.ok) { const lngs = c.geometry.coordinates[0][0].map((p) => p[0]); const w = Math.max(...lngs) - Math.min(...lngs); assert.ok(Math.abs(w * 111.32 * Math.cos((16.7 * Math.PI) / 180) - 20) < 0.5); }
  assert.equal(circleBoundary(16.7, 74.24, 0.1).ok, false); assert.equal(circleBoundary(16.7, 74.24, 500).ok, false); assert.equal(circleBoundary(95, 0, 5).ok, false);
});
