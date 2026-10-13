import test from "node:test";
import assert from "node:assert/strict";
import {
  alertLevelForSeverity, haversineMeters, isDriverVisibleStatus,
  parseBoundedInteger, parseGeoPoint, shouldSuppressAlert,
} from "../src/domain/driver-alerts.js";

test("coordinate parser accepts valid numeric strings and boundary values", () => {
  assert.deepEqual(parseGeoPoint("16.705", "74.243"), { latitude: 16.705, longitude: 74.243 });
  assert.deepEqual(parseGeoPoint(-90, 180), { latitude: -90, longitude: 180 });
});

test("coordinate parser rejects empty, non-finite and out-of-range values", () => {
  assert.equal(parseGeoPoint("", "74.2"), null);
  assert.equal(parseGeoPoint("NaN", "74.2"), null);
  assert.equal(parseGeoPoint(91, 74.2), null);
  assert.equal(parseGeoPoint(16.7, -181), null);
  assert.equal(parseGeoPoint({}, 1), null);
});

test("bounded integer parser validates request-controlled radius and corridor", () => {
  assert.equal(parseBoundedInteger(undefined, 1500, 50, 5000), 1500);
  assert.equal(parseBoundedInteger("500", 1500, 50, 5000), 500);
  assert.equal(parseBoundedInteger("4999.5", 1500, 50, 5000), null);
  assert.equal(parseBoundedInteger("5001", 1500, 50, 5000), null);
  assert.equal(parseBoundedInteger("10", 1500, 20, 250), null);
});

test("only human-reviewed active workflow statuses are alert eligible", () => {
  for (const status of ["verified", "assigned", "in_progress", "awaiting_verification", "reopened"]) {
    assert.equal(isDriverVisibleStatus(status), true, `${status} should be eligible`);
  }
  for (const status of ["candidate", "reported", "under_review", "resolved", "rejected", "unknown", null]) {
    assert.equal(isDriverVisibleStatus(status), false, `${String(status)} must not alert drivers`);
  }
});

test("alert level derives only from an authority-assessed severity field", () => {
  assert.equal(alertLevelForSeverity("severe"), "high");
  assert.equal(alertLevelForSeverity("moderate"), "medium");
  assert.equal(alertLevelForSeverity("minor"), "low");
  assert.equal(alertLevelForSeverity("unknown"), "unassessed");
  assert.equal(alertLevelForSeverity(0.99), "unassessed");
});

test("repeat suppression is active only before a parseable future expiry", () => {
  const now = new Date("2026-10-12T12:00:00.000Z");
  assert.equal(shouldSuppressAlert("2026-10-12T12:29:59.000Z", now), true);
  assert.equal(shouldSuppressAlert("2026-10-12T12:00:00.000Z", now), false);
  assert.equal(shouldSuppressAlert("2026-10-12T11:59:00.000Z", now), false);
  assert.equal(shouldSuppressAlert("not a date", now), false);
  assert.equal(shouldSuppressAlert(null, now), false);
});

test("haversine distance is zero for same point and plausible for a short drive", () => {
  const point = { latitude: 16.705, longitude: 74.243 };
  assert.equal(haversineMeters(point, point), 0);
  const adjacent = { latitude: 16.706, longitude: 74.243 };
  const metres = haversineMeters(point, adjacent);
  assert.ok(metres > 100 && metres < 120);
});
