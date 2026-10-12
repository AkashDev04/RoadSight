import test from "node:test";
import assert from "node:assert/strict";
import {
  LocationInputError,
  isValidCoordinatePair,
  selectSightingLocation,
  type ExifGps,
} from "../src/domain/sighting-location.js";

const exifGps: ExifGps = {
  latitude: 16.7050,
  longitude: 74.2433,
  accuracyM: 8.5,
  gpsObservedAt: "2026-10-10T10:00:00.000Z",
};

test("embedded image GPS is selected only when the EXIF mode was explicitly requested", () => {
  const selected = selectSightingLocation({ mode: "exif", mediaKind: "image" }, exifGps);
  assert.equal(selected.source, "exif_gps");
  assert.equal(selected.latitude, 16.705);
  assert.equal(selected.longitude, 74.2433);
  assert.equal(selected.accuracyM, 8.5);
});

test("missing EXIF GPS does not silently fall back to other coordinates", () => {
  assert.throws(
    () => selectSightingLocation({ mode: "exif", mediaKind: "image", latitude: "16.7", longitude: "74.2" }, null),
    (error: unknown) => error instanceof LocationInputError && error.statusCode === 422 && error.errorCode === "exif_gps_not_found",
  );
});

test("EXIF mode is rejected for video because telemetry GPS is not implemented", () => {
  assert.throws(
    () => selectSightingLocation({ mode: "exif", mediaKind: "video" }, exifGps),
    (error: unknown) => error instanceof LocationInputError && error.errorCode === "exif_gps_not_supported_for_video",
  );
});

test("device GPS records reported accuracy and observation timestamp", () => {
  const selected = selectSightingLocation({
    mode: "device_gps", mediaKind: "image", latitude: "16.7", longitude: "74.2", accuracyM: "12.4",
    locationObservedAt: new Date().toISOString(),
  }, exifGps);
  assert.equal(selected.source, "device_gps");
  assert.equal(selected.accuracyM, 12.4);
  assert.equal(selected.provenance.verification, "client_reported_not_hardware_attested");
});

test("invalid coordinate ranges and invalid GPS accuracy are rejected", () => {
  assert.throws(
    () => selectSightingLocation({ mode: "manual_pin", mediaKind: "image", latitude: "91", longitude: "74" }, null),
    (error: unknown) => error instanceof LocationInputError && error.errorCode === "invalid_location",
  );
  assert.throws(
    () => selectSightingLocation({ mode: "device_gps", mediaKind: "image", latitude: "16", longitude: "74", accuracyM: "-1", locationObservedAt: new Date().toISOString() }, null),
    (error: unknown) => error instanceof LocationInputError && error.errorCode === "invalid_location",
  );
});

test("device GPS rejects an observation timestamp older than seven days", () => {
  const oldTimestamp = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  assert.throws(
    () => selectSightingLocation({ mode: "device_gps", mediaKind: "image", latitude: "16.7", longitude: "74.2", accuracyM: "10", locationObservedAt: oldTimestamp }, null),
    (error: unknown) => error instanceof LocationInputError && error.errorCode === "invalid_location_timestamp",
  );
});

test("unknown location can be saved without coordinates and is marked unverified", () => {
  const selected = selectSightingLocation({ mode: "unknown", mediaKind: "video" }, null);
  assert.equal(selected.source, "unknown");
  assert.equal(selected.latitude, null);
  assert.equal(selected.longitude, null);
  assert.equal(selected.provenance.unverified, true);
});

test("coordinate pair helper rejects partial and out-of-range coordinates", () => {
  assert.equal(isValidCoordinatePair(16.7, 74.2), true);
  assert.equal(isValidCoordinatePair(16.7, null), false);
  assert.equal(isValidCoordinatePair(91, 74.2), false);
});
