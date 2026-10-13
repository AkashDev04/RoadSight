import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock3, FileVideo2, Image as ImageIcon, LocateFixed, RefreshCw, ShieldCheck } from "lucide-react";

type Sighting = {
  id: string;
  observed_at: string;
  media_captured_at: string | null;
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  location_source: string;
  media_kind: "image" | "video";
  media_size_bytes: number | string | null;
  media_original_filename: string | null;
  detector_confidence: number | string | null;
  detection_summary: { detectionCount?: number; byClass?: Record<string, number>; model?: { checkpointName?: string | null } };
  review_status: string;
  incident_id: string | null;
  match_status?: string;
  match_reason?: string | null;
  matching_confidence?: number | string | null;
  created_at: string;
};
type ApiFailure = { error?: string; message?: string; detail?: { message?: string } | string };

function describeTime(value: string | null | undefined): string {
  if (!value) return "Unknown capture time";
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : "Timestamp unavailable";
}
function formatSize(raw: number | string | null): string {
  const bytes = raw === null ? NaN : Number(raw);
  if (!Number.isFinite(bytes) || bytes < 0) return "Size n/a";
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SightingHistoryPanel({ accessToken }: { accessToken: string | null }) {
  const [items, setItems] = useState<Sighting[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!accessToken) { setItems([]); setError(""); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/sightings?limit=20&offset=0", { headers: { Authorization: `Bearer ${accessToken}` } });
      const payload = await response.json().catch(() => ({})) as { items?: Sighting[] } & ApiFailure;
      if (!response.ok) {
        const detail = typeof payload.detail === "string" ? payload.detail : payload.detail?.message;
        throw new Error(detail ?? payload.message ?? payload.error ?? `Could not load sightings (HTTP ${response.status}).`);
      }
      setItems(Array.isArray(payload.items) ? payload.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load saved sightings.");
    } finally { setBusy(false); }
  }, [accessToken]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const reload = () => { void load(); };
    window.addEventListener("roadsight:sighting-saved", reload);
    return () => window.removeEventListener("roadsight:sighting-saved", reload);
  }, [load]);

  return <section className="sighting-history-panel" id="sightings">
    <div className="sighting-history-header">
      <div><div className="sighting-kicker">MODULE 05 Â· SIGHTINGS & MATCHING</div><h2>Your submitted evidence</h2><p>Saved sightings survive refresh. Matching may link them to a canonical candidate, but authenticity and severity still require human review.</p></div>
      <button className="sighting-history-refresh" type="button" onClick={() => void load()} disabled={busy || !accessToken}><RefreshCw size={14} className={busy ? "spin" : ""} /> Refresh</button>
    </div>
    {!accessToken && <div className="sighting-history-empty"><ShieldCheck size={18} /><span>Sign in to view sightings associated with your account.</span></div>}
    {error && <div className="sighting-message error"><AlertTriangle size={15} /><span>{error}</span></div>}
    {accessToken && !busy && !error && items.length === 0 && <div className="sighting-history-empty"><LocateFixed size={19} /><span>No saved sightings yet. Run detection above and use â€œSave sighting and evidenceâ€.</span></div>}
    {items.length > 0 && <div className="sighting-history-list">{items.map((item) => {
      const classSummary = Object.entries(item.detection_summary?.byClass ?? {}).slice(0, 3).map(([name, count]) => `${name} Ã—${count}`).join(" Â· ");
      return <article className="sighting-history-item" key={item.id}>
        <div className="sighting-history-media-icon">{item.media_kind === "video" ? <FileVideo2 size={18} /> : <ImageIcon size={18} />}</div>
        <div className="sighting-history-main">
          <div className="sighting-history-title"><strong>{item.media_original_filename || "Uploaded evidence"}</strong><span className="sighting-pending-status">{item.review_status || "pending"}</span></div>
          <div className="sighting-history-meta"><span><Clock3 size={12} /> Submitted {describeTime(item.created_at)}</span><span>{formatSize(item.media_size_bytes)}</span></div>
          <div className="sighting-history-location"><LocateFixed size={13} /> {item.latitude !== null && item.longitude !== null ? `${Number(item.latitude).toFixed(6)}, ${Number(item.longitude).toFixed(6)} Â· ${item.location_source}${item.location_accuracy_m !== null ? ` Â· Â±${Math.round(Number(item.location_accuracy_m))} m` : ""}` : "Location unknown Â· follow-up required"}</div>
          <div className="sighting-history-meta"><span>{item.detection_summary?.detectionCount ?? 0} detections</span>{item.detector_confidence !== null && <span>Max confidence {Math.round(Number(item.detector_confidence) * 100)}%</span>}{classSummary && <span>{classSummary}</span>}</div>
          <div className="sighting-match-line"><span className={`sighting-match-status ${item.match_status ?? "unmatched"}`}>{(item.match_status ?? "unmatched").replace(/_/g, " ")}</span>{item.incident_id && <span>Canonical incident {item.incident_id.slice(0, 8).toUpperCase()}</span>}{item.matching_confidence !== null && item.matching_confidence !== undefined && <span>Match score {Math.round(Number(item.matching_confidence) * 100)}%</span>}</div>
          {item.media_captured_at && <div className="sighting-history-meta"><span>Capture time: {describeTime(item.media_captured_at)}</span></div>}
          <div className="sighting-id">ID {item.id}</div>
        </div>
      </article>;
    })}</div>}
    <div className="sighting-history-footnote">Location provenance records how coordinates were selected, not proof that metadata or the browser report is authentic. No coordinates are fabricated when location is unavailable.</div>
  </section>;
}
