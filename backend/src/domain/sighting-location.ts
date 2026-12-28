export type LocationMode = "exif" | "device_gps" | "manual_pin" | "unknown" | "live_camera";
export type LocationSource = "exif_gps" | "device_gps" | "manual_pin" | "unknown";

export type ExifGps = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  gpsObservedAt: string | null;
};

export type LocationSelectionInput = {
  mode: unknown;
  mediaKind: "image" | "video";
  latitude?: unknown;
  longitude?: unknown;
  accuracyM?: unknown;
  locationObservedAt?: unknown;
};

export type SelectedLocation = {
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  source: LocationSource;
  locationObservedAt: string | null;
  provenance: Record<string, unknown>;
};

export class LocationInputError extends Error {
  readonly statusCode: number;
  readonly errorCode: string;
  constructor(statusCode: number, errorCode: string, message: string) {
    super(message);
    this.name = "LocationInputError";
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

function coordinate(value: unknown, minimum: number, maximum: number, field: string): number {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new LocationInputError(400, "invalid_location", `${field} is required for this location mode.`);
  }
  if (typeof value === "string" && value.trim() === "") {
    throw new LocationInputError(400, "invalid_location", `${field} is required for this location mode.`);
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < minimum || parsed > maximum) {
    throw new LocationInputError(400, "invalid_location", `${field} must be between ${minimum} and ${maximum}.`);
  }
  return parsed;
}

function positiveOrZero(value: unknown, field: string, maximum: number): number {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new LocationInputError(400, "invalid_location", `${field} is required for device GPS.`);
  }
  if (typeof value === "string" && value.trim() === "") {
    throw new LocationInputError(400, "invalid_location", `${field} is required for device GPS.`);
  }
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maximum) {
    throw new LocationInputError(400, "invalid_location", `${field} must be between 0 and ${maximum}.`);
  }
  return parsed;
}

function isoTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.length > 64) {
    throw new LocationInputError(400, "invalid_location_timestamp", "The browser GPS sample must include its observation timestamp.");
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) {
    throw new LocationInputError(400, "invalid_location_timestamp", "The browser GPS observation timestamp is invalid.");
  }
  // Reject wildly stale/future location timestamps. This is a sanity check, not attestation.
  const delta = Math.abs(Date.now() - parsed.getTime());
  if (delta > 7 * 24 * 60 * 60 * 1000) {
    throw new LocationInputError(400, "invalid_location_timestamp", "The browser GPS sample must be less than seven days old.");
  }
  return parsed.toISOString();
}

export function selectSightingLocation(input: LocationSelectionInput, exifGps: ExifGps | null): SelectedLocation {
  const mode = input.mode;
  if (mode === "exif") {
    if (input.mediaKind !== "image") {
      throw new LocationInputError(400, "exif_gps_not_supported_for_video", "This module reads embedded EXIF GPS from images only. Choose device GPS, manual coordinates, or unknown location for a video.");
    }
    if (!exifGps) {
      // Intentionally do not fall back to current browser GPS or a guessed location.
      throw new LocationInputError(422, "exif_gps_not_found", "No valid embedded GPS coordinates were found in this image. Choose device GPS, enter manual coordinates, or save with an unknown location.");
    }
    return {
      latitude: exifGps.latitude,
      longitude: exifGps.longitude,
      accuracyM: exifGps.accuracyM,
      source: "exif_gps",
      locationObservedAt: exifGps.gpsObservedAt,
      provenance: {
        selectedMode: "exif",
        extractor: "exifr",
        embeddedGpsFound: true,
        coordinateOrigin: "image_metadata",
        gpsTimestampPresent: Boolean(exifGps.gpsObservedAt),
        accuracySource: exifGps.accuracyM === null ? "not_available" : "exif_gps_horizontal_positioning_error",
        verification: "metadata_presence_only_not_authenticity_verified",
      },
    };
  }

  if (mode === "device_gps") {
    const latitude = coordinate(input.latitude, -90, 90, "Latitude");
    const longitude = coordinate(input.longitude, -180, 180, "Longitude");
    const accuracyM = positiveOrZero(input.accuracyM, "GPS accuracy (metres)", 100000);
    const observedAt = isoTimestamp(input.locationObservedAt);
    return {
      latitude,
      longitude,
      accuracyM,
      source: "device_gps",
      locationObservedAt: observedAt,
      provenance: {
        selectedMode: "device_gps",
        coordinateOrigin: "browser_geolocation",
        browserReportedAccuracyM: accuracyM,
        browserTimestampProvided: true,
        currentDeviceLocationMayDifferFromMediaCapture: true,
        verification: "client_reported_not_hardware_attested",
      },
    };
  }

  if (mode === "manual_pin") {
    const latitude = coordinate(input.latitude, -90, 90, "Latitude");
    const longitude = coordinate(input.longitude, -180, 180, "Longitude");
    return {
      latitude,
      longitude,
      accuracyM: null,
      source: "manual_pin",
      locationObservedAt: null,
      provenance: {
        selectedMode: "manual_pin",
        coordinateOrigin: "user_entered_coordinates",
        accuracyKnown: false,
        verification: "user_supplied_requires_review",
      },
    };
  }

  if (mode === "unknown") {
    return {
      latitude: null,
      longitude: null,
      accuracyM: null,
      source: "unknown",
      locationObservedAt: null,
      provenance: {
        selectedMode: "unknown",
        coordinateOrigin: "not_provided",
        unverified: true,
        followUpRequired: "add_location_or_review_manually",
      },
    };
  }

  throw new LocationInputError(400, "invalid_location_mode", "Choose embedded image GPS, current device GPS, manual coordinates, or unknown location.");
}

export function isValidCoordinatePair(latitude: unknown, longitude: unknown): boolean {
  return typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
}


/**
 * Location for a live-camera frame, taken ONLY from the server-signed receipt
 * (see capture-location.ts). Client-sent coordinates are ignored in this mode.
 * An unverified capture is stored honestly as unknown - never as a guess.
 */
export function selectLiveCameraLocation(capture: unknown): SelectedLocation {
  const c = typeof capture === "object" && capture !== null ? capture as Record<string, unknown> : null;
  if (c && c.status === "verified" && typeof c.latitude === "number" && typeof c.longitude === "number"
    && typeof c.accuracyM === "number" && typeof c.gpsTimestamp === "string") {
    return {
      latitude: c.latitude, longitude: c.longitude, accuracyM: c.accuracyM, source: "device_gps",
      locationObservedAt: c.gpsTimestamp,
      provenance: {
        selectedMode: "live_camera", coordinateOrigin: "browser_geolocation_at_capture",
        captureWorkflow: "live_camera", gpsAgeAtCaptureMs: c.gpsAgeMs ?? null, frameCapturedAt: c.capturedAt ?? null,
        browserReportedAccuracyM: c.accuracyM, serverValidated: true,
        verification: "server_validated_freshness_not_hardware_attested",
      },
    };
  }
  return {
    latitude: null, longitude: null, accuracyM: null, source: "unknown", locationObservedAt: null,
    provenance: {
      selectedMode: "live_camera", captureWorkflow: "live_camera", locationVerified: false,
      unverifiedReason: c && typeof c.reason === "string" ? c.reason : "no_location",
    },
  };
}
