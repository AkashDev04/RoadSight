import { haversineM } from "../nav/geo";

export type SavedMark = { lat: number; lng: number; at: number };
export type SkipReason = "no_detection" | "low_confidence" | "no_gps" | "no_receipt" | "duplicate" | "rate_limited";
export type Offer = { detectionCount: number; maxConfidence: number | null; hasReceipt: boolean; location: { lat: number; lng: number } | null; now: number };
export const DUP_DISTANCE_M = 25, DUP_WINDOW_MS = 20_000, MAX_SAVES_PER_MINUTE = 12;

/**
 * Decides whether a live-camera frame is saved automatically.
 * Frames without a fresh validated GPS fix are never saved automatically (no invented or stale locations).
 */
export function shouldAutoSave(o: Offer, minConfidence: number, recent: SavedMark[]): { ok: true } | { ok: false; reason: SkipReason } {
  if (o.detectionCount < 1) return { ok: false, reason: "no_detection" };
  if (!o.hasReceipt) return { ok: false, reason: "no_receipt" };
  if ((o.maxConfidence ?? 0) < minConfidence) return { ok: false, reason: "low_confidence" };
  if (!o.location) return { ok: false, reason: "no_gps" };
  const here: [number, number] = [o.location.lng, o.location.lat];
  if (recent.some((m) => o.now - m.at <= DUP_WINDOW_MS && haversineM([m.lng, m.lat], here) <= DUP_DISTANCE_M)) return { ok: false, reason: "duplicate" };
  if (recent.filter((m) => o.now - m.at <= 60_000).length >= MAX_SAVES_PER_MINUTE) return { ok: false, reason: "rate_limited" };
  return { ok: true };
}
