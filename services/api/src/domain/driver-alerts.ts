export type GeoPoint = { latitude: number; longitude: number };
export type DriverAlertLevel = "high" | "medium" | "low" | "unassessed";

export const DRIVER_VISIBLE_STATUSES = [
  "verified", "assigned", "in_progress", "awaiting_verification", "reopened",
] as const;

function readFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseGeoPoint(latitudeValue: unknown, longitudeValue: unknown): GeoPoint | null {
  const latitude = readFiniteNumber(latitudeValue);
  const longitude = readFiniteNumber(longitudeValue);
  if (latitude === null || longitude === null) return null;
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

export function parseBoundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number | null {
  if (value === undefined || value === null) return fallback;
  const parsed = typeof value === "number" ? value
    : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < minimum || parsed > maximum) return null;
  return parsed;
}

export function isDriverVisibleStatus(status: unknown): boolean {
  return typeof status === "string" && (DRIVER_VISIBLE_STATUSES as readonly string[]).includes(status);
}

/** Severity must come from an authority assessment; detector confidence is not severity. */
export function alertLevelForSeverity(severity: unknown): DriverAlertLevel {
  if (severity === "severe") return "high";
  if (severity === "moderate") return "medium";
  if (severity === "minor") return "low";
  return "unassessed";
}

export function shouldSuppressAlert(suppressionUntil: string | Date | null | undefined, now = new Date()): boolean {
  if (!suppressionUntil) return false;
  const timestamp = suppressionUntil instanceof Date ? suppressionUntil.getTime() : Date.parse(suppressionUntil);
  return Number.isFinite(timestamp) && timestamp > now.getTime();
}

export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDifference = radians(b.latitude - a.latitude);
  const longitudeDifference = radians(b.longitude - a.longitude);
  const aLat = radians(a.latitude);
  const bLat = radians(b.latitude);
  const h = Math.sin(latitudeDifference / 2) ** 2
    + Math.cos(aLat) * Math.cos(bLat) * Math.sin(longitudeDifference / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
