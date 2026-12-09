import path from "node:path";

export type StoredBox = { n: string; c: number; b: [number, number, number, number] };
const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Compact, bounded copy of detector boxes (input-pixel coordinates) stored with a sighting for authority review. */
export function sanitizeBoxes(raw: unknown): StoredBox[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredBox[] = [];
  for (const d of raw.slice(0, 20)) {
    const x = d as { class_name?: unknown; n?: unknown; confidence?: unknown; c?: unknown; bbox_xyxy?: Record<string, unknown>; b?: unknown };
    const name = typeof x.class_name === "string" ? x.class_name : typeof x.n === "string" ? x.n : null;
    const conf = fin(x.confidence) ? x.confidence : fin(x.c) ? x.c : null;
    const box = x.bbox_xyxy
      ? [x.bbox_xyxy.x1, x.bbox_xyxy.y1, x.bbox_xyxy.x2, x.bbox_xyxy.y2]
      : Array.isArray(x.b) && x.b.length === 4 ? x.b : null;
    if (!name || conf === null || conf < 0 || conf > 1 || !box || !box.every(fin) || box.some((v) => (v as number) < -1 || (v as number) > 20000)) continue;
    out.push({ n: name.slice(0, 40), c: Math.round(conf * 1000) / 1000, b: box.map((v) => Math.round(v as number)) as [number, number, number, number] });
  }
  return out;
}

const URI = /^local:\/\/sightings\/([A-Za-z0-9][A-Za-z0-9._-]{0,120})$/;
/** Resolve a stored evidence URI to a file inside the evidence root, or null (traversal-safe). */
export function sightingEvidencePath(uri: unknown, root: string): string | null {
  if (typeof uri !== "string") return null;
  const m = URI.exec(uri);
  if (!m || m[1].includes("..")) return null;
  const base = path.resolve(root, "sightings");
  const full = path.resolve(base, m[1]);
  return full.startsWith(`${base}${path.sep}`) ? full : null;
}
export const EVIDENCE_MIME = new Set(["image/jpeg", "image/png", "image/webp", "video/mp4", "video/quicktime", "video/webm"]);
