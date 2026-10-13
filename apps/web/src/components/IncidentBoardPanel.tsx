import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock3, Layers3, MapPin, RefreshCw, ShieldCheck } from "lucide-react";

type Incident = {
  id: string;
  incident_code: string | null;
  title: string;
  severity: "unknown" | "minor" | "moderate" | "severe" | string;
  status: string;
  latitude: number | string;
  longitude: number | string;
  location_source: string;
  first_observed_at: string;
  last_observed_at: string;
  detector_confidence: number | string | null;
  matching_method: string | null;
  matching_confidence: number | string | null;
  sighting_count: number | string;
  pending_sighting_count: number | string;
};
type ApiFailure = { error?: string; message?: string };

function formatDate(value: string | null | undefined): string {
  if (!value) return "Unknown";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "Unknown";
}
function count(value: number | string | null | undefined): number {
  const result = Number(value);
  return Number.isFinite(result) && result >= 0 ? result : 0;
}

export default function IncidentBoardPanel({ accessToken }: { accessToken: string | null }) {
  const [items, setItems] = useState<Incident[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!accessToken) { setItems([]); setError(""); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/v1/incidents?limit=20&offset=0", {
        headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store",
      });
      const payload = await response.json().catch(() => ({})) as { items?: Incident[] } & ApiFailure;
      if (!response.ok) throw new Error(payload.message ?? payload.error ?? `Could not load canonical incidents (HTTP ${response.status}).`);
      setItems(Array.isArray(payload.items) ? payload.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load canonical incidents.");
    } finally { setBusy(false); }
  }, [accessToken]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const reload = () => { void load(); };
    window.addEventListener("roadsight:sighting-saved", reload);
    window.addEventListener("roadsight:incident-updated", reload);
    return () => {
      window.removeEventListener("roadsight:sighting-saved", reload);
      window.removeEventListener("roadsight:incident-updated", reload);
    };
  }, [load]);

  return <section className="incident-board" id="incidents">
    <div className="incident-board-header">
      <div><div className="sighting-kicker">MODULE 05 Â· CANONICAL INCIDENTS</div><h2>Road-hazard candidates</h2><p>Likely duplicate sightings are grouped into a canonical incident. These are candidates, not verified hazards; severity stays unknown until an authorized human reviews the evidence.</p></div>
      <button className="sighting-history-refresh" type="button" onClick={() => void load()} disabled={busy || !accessToken}><RefreshCw size={14} className={busy ? "spin" : ""} /> Refresh</button>
    </div>
    {!accessToken && <div className="sighting-history-empty"><ShieldCheck size={18} /><span>Sign in to view canonical incident candidates.</span></div>}
    {error && <div className="sighting-message error"><AlertTriangle size={15} /><span>{error}</span></div>}
    {accessToken && !busy && !error && items.length === 0 && <div className="sighting-history-empty"><Layers3 size={19} /><span>No canonical incidents yet. Save a sighting with a positive detection and a known location to create the first candidate.</span></div>}
    {items.length > 0 && <div className="incident-board-list">{items.map((item) => <article className="incident-board-item" key={item.id}>
      <div className="incident-board-icon"><MapPin size={18} /></div>
      <div className="incident-board-main">
        <div className="incident-board-title"><strong>{item.title || "Road hazard candidate"}</strong><span className={`incident-status-pill ${item.status}`}>{item.status.replace(/_/g, " ")}</span></div>
        <div className="incident-board-code">{item.incident_code || `RS-${item.id.slice(0, 8).toUpperCase()}`} Â· {item.id.slice(0, 8).toUpperCase()}</div>
        <div className="incident-board-location"><MapPin size={13} /> {Number(item.latitude).toFixed(6)}, {Number(item.longitude).toFixed(6)} Â· {item.location_source?.replace(/_/g, " ") || "location source unavailable"}</div>
        <div className="incident-board-meta"><span><Layers3 size={12} /> {count(item.sighting_count)} linked sighting(s)</span><span>{count(item.pending_sighting_count)} pending review</span><span><Clock3 size={12} /> Last seen {formatDate(item.last_observed_at)}</span></div>
        <div className="incident-board-note"><span className={`incident-severity ${item.severity}`}>Severity: {item.severity}</span>{item.matching_method && <span>Latest match: {item.matching_method.replace(/_/g, " ")}</span>}{item.matching_confidence !== null && item.matching_confidence !== undefined && <span>Score {Math.round(Number(item.matching_confidence) * 100)}%</span>}</div>
      </div>
    </article>)}</div>}
    <div className="incident-board-footnote">Exact file SHA-256, proximity, time and detector-class overlap are matching signals. This version does not compute perceptual image hashes; automated match scores are heuristic, not calibrated probabilities.</div>
  </section>;
}
