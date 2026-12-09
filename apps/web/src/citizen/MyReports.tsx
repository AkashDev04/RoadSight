import { useCallback, useEffect, useState } from "react";
import { Camera, FileVideo, Image as ImageIcon, MapPin, RefreshCw } from "lucide-react";
import { call, when } from "../workflow/common";
import { EmptyState, Kpi } from "../shell/ui";

type Item = {
  id: string; created_at: string; media_kind: "image" | "video"; media_original_filename: string | null; latitude: number | null; longitude: number | null; location_accuracy_m: number | null;
  location_source: string; detector_confidence: number | string | null; detection_summary: { detectionCount?: number } | null; review_status: string; incident_id: string | null; match_status?: string; match_reason?: string | null;
};
const SOURCE: Record<string, string> = { device_gps: "Device GPS", exif: "Photo GPS", manual_pin: "Manual pin", unknown: "Unknown" };

function Progress({ it }: { it: Item }) {
  const reviewed = it.review_status !== "pending";
  const steps: Array<[string, boolean]> = [["Submitted", true], ["Matched to an incident", !!it.incident_id], ["Reviewed by an authority", reviewed]];
  return <ol className="mr-prog" aria-label="Report progress">{steps.map(([l, done]) => <li key={l} data-done={done}><i>{done ? "\u2713" : ""}</i>{l}</li>)}</ol>;
}

export default function MyReports({ accessToken, onNavigate }: { accessToken: string; onNavigate?: (v: "report") => void }) {
  const [items, setItems] = useState<Item[] | null>(null); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    try { const d = await call<{ items: Item[] }>("/api/v1/sightings?limit=50&offset=0", accessToken); setItems(d.items); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load your reports."); } finally { setBusy(false); }
  }, [accessToken]);
  useEffect(() => { void load(); const r = () => void load(); window.addEventListener("roadsight:sighting-saved", r); return () => window.removeEventListener("roadsight:sighting-saved", r); }, [load]);

  if (items === null && !error) return <div className="rs-skeleton" role="status" aria-label="Loading reports" />;
  const list = items ?? [];
  return (
    <div className="wf">
      {error && <p className="wf-err" role="alert">{error}</p>}
      <div className="kpi-grid">
        <Kpi label="Submitted" value={list.length} />
        <Kpi label="Matched to an incident" value={list.filter((i) => i.incident_id).length} />
        <Kpi label="Reviewed" value={list.filter((i) => i.review_status !== "pending").length} tone="good" />
        <Kpi label="Awaiting review" value={list.filter((i) => i.review_status === "pending").length} tone={list.some((i) => i.review_status === "pending") ? "warn" : undefined} />
      </div>
      <div className="wf-bar"><span className="wf-note">Matching can link a report to a known hazard, but authenticity and severity still need an authority's review.</span>
        <button type="button" className="btn btn-sm" style={{ marginLeft: "auto" }} onClick={() => void load()} disabled={busy}><RefreshCw size={15} className={busy ? "spin" : ""} aria-hidden="true" /> Refresh</button></div>
      {list.length === 0 ? <EmptyState icon={Camera} title="No reports yet" text="Reports you save from the camera or an upload appear here with their review progress." action={onNavigate && <button type="button" className="btn btn-primary" onClick={() => onNavigate("report")}>Report a pothole</button>} /> : (
        <div className="wf-cards">{list.map((it) => (
          <article key={it.id} className="wf-card">
            <div className="wf-row"><div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>{it.media_kind === "video" ? <FileVideo size={18} aria-hidden="true" /> : <ImageIcon size={18} aria-hidden="true" />}<b className="mr-name">{it.media_original_filename || "Uploaded evidence"}</b></div><span className="wf-status">{it.review_status}</span></div>
            <Progress it={it} />
            <dl className="wf-kv">
              <dt>Submitted</dt><dd>{when(it.created_at)}</dd>
              <dt>Location</dt><dd><MapPin size={13} aria-hidden="true" /> {it.latitude !== null && it.longitude !== null ? `${Number(it.latitude).toFixed(5)}, ${Number(it.longitude).toFixed(5)} · ${SOURCE[it.location_source] ?? it.location_source}${it.location_accuracy_m != null ? ` ±${Math.round(Number(it.location_accuracy_m))} m` : ""}` : "No coordinates (unverified)"}</dd>
              <dt>AI candidates</dt><dd>{it.detection_summary?.detectionCount ?? 0}{it.detector_confidence != null ? ` · top ${Math.round(Number(it.detector_confidence) * 100)}%` : ""}</dd>
              {it.match_status && <><dt>Match</dt><dd style={{ textTransform: "capitalize" }}>{it.match_status.replace(/_/g, " ")}</dd></>}
            </dl>
          </article>))}</div>)}
    </div>
  );
}
