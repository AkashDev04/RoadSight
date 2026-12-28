/** Validates device-GPS provenance sent with a live-camera frame. Never invents coordinates. */
export type CaptureLocation =
  | { status: "verified"; latitude: number; longitude: number; accuracyM: number; gpsTimestamp: string; capturedAt: string; gpsAgeMs: number; source: "device_gps" }
  | { status: "unverified"; reason: "no_location" | "invalid_values" | "inaccurate" | "stale_fix" | "clock_mismatch" };

export const MAX_ACCURACY_M = 50;
export const MAX_GPS_AGE_MS = 15_000;
export const MAX_CLOCK_SKEW_MS = 120_000;

type Raw = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseCaptureLocation(headers: Raw, nowMs: number = Date.now()): CaptureLocation {
  const latS = one(headers["x-capture-lat"]), lngS = one(headers["x-capture-lng"]);
  if (latS === undefined || lngS === undefined) return { status: "unverified", reason: "no_location" };
  const latitude = Number(latS), longitude = Number(lngS);
  const accuracyM = Number(one(headers["x-capture-accuracy-m"]));
  const gpsMs = Number(one(headers["x-capture-gps-ts"]));
  const capMs = Number(one(headers["x-capture-ts"]));
  if (![latitude, longitude, accuracyM, gpsMs, capMs].every(Number.isFinite)
    || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracyM <= 0
    || (latitude === 0 && longitude === 0)) return { status: "unverified", reason: "invalid_values" };
  if (Math.abs(capMs - nowMs) > MAX_CLOCK_SKEW_MS) return { status: "unverified", reason: "clock_mismatch" };
  const gpsAgeMs = capMs - gpsMs;
  if (gpsAgeMs < -5_000 || gpsAgeMs > MAX_GPS_AGE_MS) return { status: "unverified", reason: "stale_fix" };
  if (accuracyM > MAX_ACCURACY_M) return { status: "unverified", reason: "inaccurate" };
  return {
    status: "verified", source: "device_gps",
    latitude: Math.round(latitude * 1e6) / 1e6, longitude: Math.round(longitude * 1e6) / 1e6,
    accuracyM: Math.round(accuracyM * 10) / 10,
    gpsTimestamp: new Date(gpsMs).toISOString(), capturedAt: new Date(capMs).toISOString(),
    gpsAgeMs: Math.max(0, Math.round(gpsAgeMs)),
  };
}
