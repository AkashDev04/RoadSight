import { useCallback, useEffect, useRef, useState } from "react";
import DetectionOverlay from "../components/DetectionOverlay";
import "../styles/workflow.css";

export type Role = "citizen" | "authority" | "contractor" | "platform_admin";
export type Incident = { id: string; incident_code: string | null; title: string; description: string | null; severity: string; status: string; latitude: number; longitude: number; authority_organization_id: string | null; sighting_count: number; pending_sighting_count: number };
export type Contractor = { id: string; display_name: string; email: string; organization_id: string; organization_name: string };
export type Municipality = { id: string; name: string };
export type RepairEvidence = { id: string; mimeType: string; sizeBytes: number; originalFilename: string; uploadedAt: string; downloadUrl: string };
export type WorkOrder = { id: string; work_order_code: string; incident_id: string; status: string; priority: string; due_at: string | null; repair_notes: string | null; verification_notes: string | null; rework_count: number; is_overdue: boolean; incident_code: string | null; incident_title: string; incident_severity: string; incident_status: string; contractor_display_name: string | null; contractor_organization_name: string | null; repair_evidence: RepairEvidence[]; updated_at: string };
export type Board = { role: Role; organizationId: string | null; incidents: Incident[]; contractors: Contractor[]; municipalityOrganizations: Municipality[]; workOrders: WorkOrder[] };

export async function call<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers); headers.set("Authorization", `Bearer ${token}`);
  if (init?.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const r = await fetch(url, { ...init, headers, cache: "no-store" });
  const body = (await r.json().catch(() => ({}))) as { message?: string; error?: string } & T;
  if (!r.ok) throw new Error(body.message ?? body.error ?? `Request failed (HTTP ${r.status}).`);
  return body as T;
}
export const post = <T,>(url: string, token: string, data: unknown) => call<T>(url, token, { method: "POST", body: JSON.stringify(data) });

/** Loads the role-scoped workflow board; `act` runs a mutation, then reloads and reports the outcome. */
export function useBoard(token: string) {
  const tokenRef = useRef(token); tokenRef.current = token;
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(true); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const reload = useCallback(async () => {
    try { setBoard(await call<Board>("/api/v1/workflows/board", tokenRef.current)); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load the board."); } finally { setLoading(false); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  const act = useCallback(async (okMessage: string, fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(""); setNotice("");
    try { await fn(); setNotice(okMessage); await reload(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : "The action failed."); return false; } finally { setBusy(false); }
  }, [reload]);
  return { board, loading, busy, error, notice, reload, act, setError };
}

const LABEL: Record<string, string> = { minor: "Minor", moderate: "Moderate", severe: "Severe", unassessed: "Not assessed" };
export const SeverityBadge = ({ value }: { value: string | null }) => <span className={`wf-sev wf-sev-${value && LABEL[value] ? value : "unassessed"}`}>{(value && LABEL[value]) || "Not assessed"}</span>;
export const StatusBadge = ({ value }: { value: string }) => <span className="wf-status">{value.replace(/_/g, " ")}</span>;
/** Incidents waiting for an authority decision (not yet reviewed, not closed). */
export const needsReview = (status: string) => !["verified", "assigned", "in_progress", "awaiting_verification", "reopened", "resolved", "rejected"].includes(status);
export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "–");

/** Authenticated image/video; boxes (input-pixel coords) are drawn only when dimensions are known. */
export type Box = { n: string; c: number; b: [number, number, number, number] };
export function EvidenceMedia({ url, token, mime, alt, boxes, dims }: { url: string; token: string; mime: string | null; alt: string; boxes?: Box[]; dims?: { width: number; height: number } | null }) {
  const [src, setSrc] = useState<string | null>(null); const [err, setErr] = useState(false);
  const tokenRef = useRef(token); tokenRef.current = token;
  useEffect(() => {
    let dead = false, made: string | null = null;
    fetch(url, { headers: { Authorization: `Bearer ${tokenRef.current}` }, cache: "no-store" })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("x")))).then((b) => { if (!dead) { made = URL.createObjectURL(b); setSrc(made); } }).catch(() => { if (!dead) setErr(true); });
    return () => { dead = true; if (made) URL.revokeObjectURL(made); };
  }, [url]);
  if (err) return <div className="wf-media wf-media-empty">Evidence file unavailable</div>;
  if (!src) return <div className="wf-media wf-media-empty" role="status">Loading evidence…</div>;
  if (mime?.startsWith("video/")) return <video className="wf-media" src={src} controls preload="metadata" aria-label={alt} />;
  return (
    <div className="wf-media" style={dims ? { aspectRatio: `${dims.width} / ${dims.height}` } : undefined}>
      <img src={src} alt={alt} />
      {boxes && boxes.length > 0 && dims && <div className="wf-boxes"><DetectionOverlay width={dims.width} height={dims.height} detections={boxes.map((x) => ({ class_name: x.n, confidence: x.c, bbox_xyxy: { x1: x.b[0], y1: x.b[1], x2: x.b[2], y2: x.b[3] } }))} /></div>}
    </div>
  );
}
