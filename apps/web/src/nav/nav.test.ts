import assert from "node:assert/strict";
import test from "node:test";
import { buildRoute, project, remainingLine, type LngLat } from "./geo";
import { formatDistance, formatDuration, guidanceAt, instructionFor, type Step } from "./guidance";
import { OffRouteDetector } from "./offroute";
import { HazardAlertEngine, type HazardAhead } from "./alerts";

// ~1.1 km east-west line at latitude 16.7
const line: LngLat[] = Array.from({ length: 11 }, (_, i) => [74.2 + i * 0.001, 16.7]);
const route = buildRoute(line);

test("project: on-route point has ~0 offset; side offset is measured in metres", () => {
  const on = project(route, [74.205, 16.7]);
  assert.ok(on.offsetM < 1); assert.ok(Math.abs(on.alongM - route.total / 2) < 2);
  const side = project(route, [74.205, 16.7 + 0.0009]); // ~100 m north
  assert.ok(side.offsetM > 90 && side.offsetM < 110);
});
test("remainingLine thins long lines but keeps the end", () => {
  const long = buildRoute(Array.from({ length: 5000 }, (_, i) => [74 + i * 1e-5, 16] as LngLat));
  const r = remainingLine(long, 0, 1500);
  assert.ok(r.length <= 1501); assert.deepEqual(r[r.length - 1], long.coords[4999]);
});
const steps: Step[] = [
  { type: "depart", modifier: null, name: "Station Rd", distanceM: 500, durationS: 60, location: [74.2, 16.7], roundaboutExit: null },
  { type: "turn", modifier: "left", name: "MG Road", distanceM: 600, durationS: 70, location: [74.205, 16.7], roundaboutExit: null },
  { type: "arrive", modifier: null, name: "", distanceM: 0, durationS: 0, location: [74.21, 16.7], roundaboutExit: null },
];
test("guidance: next maneuver and distance are relative to progress", () => {
  const g = guidanceAt(route, steps, 130, 200);
  assert.equal(g.stepIndex, 0); assert.equal(g.next?.type, "turn");
  assert.ok(g.distanceToNextM > 250 && g.distanceToNextM < 350);
  assert.ok(guidanceAt(route, steps, 130, route.total - 5).arrived);
});
test("instruction text and formatting", () => {
  assert.equal(instructionFor(steps[1]), "Turn left onto MG Road");
  assert.equal(instructionFor({ ...steps[1], type: "roundabout", roundaboutExit: 2, modifier: null, name: "" }), "At the roundabout take the second exit");
  assert.equal(formatDistance(84), "80 m"); assert.equal(formatDistance(1240), "1.2 km"); assert.equal(formatDuration(3900), "1 h 05 min");
});
test("off-route needs 3 consecutive misses, is accuracy-aware and cools down", () => {
  const d = new OffRouteDetector(3, 15_000);
  assert.equal(d.update(60, 5, 0), false); assert.equal(d.update(60, 5, 1000), false); assert.equal(d.update(60, 5, 2000), true);
  assert.equal(d.update(60, 5, 3000), false); // cooldown
  assert.equal(d.update(60, 60, 30_000), false); // poor accuracy widens the threshold (90 m)
  const e = new OffRouteDetector(3, 0); e.update(60, 5, 0); e.update(5, 5, 1); assert.equal(e.update(60, 5, 2), false); // recovery resets the count
});
const h = (id: string, d: number, severity: HazardAhead["severity"] = "severe"): HazardAhead => ({ id, severity, status: "verified", distanceAheadM: d });
test("alerts: severe spoken once per stage, not repeated by GPS jitter", () => {
  const e = new HazardAlertEngine("severe");
  assert.equal(e.evaluate([h("a", 450)], 0).speak, null);
  assert.match(e.evaluate([h("a", 390)], 10_000).speak ?? "", /Severe pothole ahead in 400 metres/);
  assert.equal(e.evaluate([h("a", 395)], 20_000).speak, null);
  assert.equal(e.evaluate([h("a", 385)], 30_000).speak, null);
  assert.match(e.evaluate([h("a", 110)], 40_000).speak ?? "", /Severe pothole ahead in 100 metres/);
  assert.equal(e.evaluate([h("a", 90)], 60_000).speak, null);
});
test("alerts: moderate silent in severe mode, spoken in all mode; unassessed never spoken", () => {
  assert.equal(new HazardAlertEngine("severe").evaluate([h("m", 200, "moderate")], 0).speak, null);
  assert.ok(new HazardAlertEngine("all").evaluate([h("m", 200, "moderate")], 0).speak);
  assert.equal(new HazardAlertEngine("all").evaluate([h("u", 100, null)], 0).speak, null);
});
test("alerts: simultaneous hazards are grouped; cooldown enforced; off mode silent; passed hazards ignored", () => {
  const e = new HazardAlertEngine("severe");
  assert.match(e.evaluate([h("a", 300), h("b", 350)], 0).speak ?? "", /2 potholes ahead\. Nearest in 300 metres/);
  assert.equal(e.evaluate([h("c", 100)], 1000).speak, null); // 5 s cooldown
  assert.ok(e.evaluate([h("c", 100)], 7000).speak);
  const off = new HazardAlertEngine("off"); const out = off.evaluate([h("a", 100), h("p", -50)], 0);
  assert.equal(out.speak, null); assert.equal(out.visible.length, 1);
});

test("alerts: unreviewed AI detections speak only in candidates mode, worded as possible", () => {
  const c: HazardAhead = { id: "c1", severity: null, status: "candidate", distanceAheadM: 180, reviewed: false };
  assert.equal(new HazardAlertEngine("severe").evaluate([c], 0).speak, null);
  assert.equal(new HazardAlertEngine("all").evaluate([c], 0).speak, null);
  assert.match(new HazardAlertEngine("candidates").evaluate([c], 0).speak ?? "", /Possible pothole ahead in 200 metres/);
  assert.equal(new HazardAlertEngine("severe").evaluate([c], 0).visible.length, 1); // still shown visually
});
