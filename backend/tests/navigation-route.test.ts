import assert from "node:assert/strict";
import test from "node:test";
import { parseClientLine, parseGeocode, parseOsrmSteps } from "../src/domain/navigation-route.js";

const step = (o: object = {}) => ({ name: "MG Road", distance: 120.4, duration: 18, maneuver: { type: "turn", modifier: "left", location: [74.24, 16.7] }, ...o });

test("parseOsrmSteps keeps valid steps and drops malformed ones", () => {
  const out = parseOsrmSteps({ legs: [{ steps: [step(), step({ distance: -1 }), step({ maneuver: { type: "turn", location: [200, 0] } }), { nope: 1 }] }] });
  assert.equal(out.length, 1);
  assert.deepEqual([out[0].type, out[0].modifier, out[0].distanceM], ["turn", "left", 120]);
});
test("parseOsrmSteps tolerates missing legs", () => { assert.deepEqual(parseOsrmSteps({}), []); assert.deepEqual(parseOsrmSteps(null), []); });
test("parseClientLine validates shape, ranges and size", () => {
  assert.ok(parseClientLine([[74, 16], [74.1, 16.1]]));
  assert.equal(parseClientLine([[74, 16]]), null);
  assert.equal(parseClientLine([[74, 16], [74, 91]]), null);
  assert.equal(parseClientLine([[74, 16], ["a", 1]]), null);
  assert.equal(parseClientLine(Array.from({ length: 3001 }, () => [74, 16])), null);
});
test("parseGeocode returns bounded, valid hits only", () => {
  const hits = parseGeocode([{ display_name: "Kolhapur", lat: "16.7", lon: "74.24" }, { display_name: "bad", lat: "x", lon: "1" }]);
  assert.equal(hits.length, 1); assert.equal(hits[0].latitude, 16.7);
});
