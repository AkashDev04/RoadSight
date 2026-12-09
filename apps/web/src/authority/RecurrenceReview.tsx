import { useCallback, useEffect, useState } from "react";
import { RefreshCw, ScanSearch, ShieldCheck } from "lucide-react";
import { call, post, SeverityBadge, when } from "../workflow/common";
import { EmptyState } from "../shell/ui";

type Review = { id: string; incident_id: string; distance_meters: number | string; hours_after_resolution: number | string; incident_code: string | null; incident_title: string; severity: string; latitude: number; longitude: number; sighting_observed_at: string; location_source: string; detector_confidence: number | string | null };

export default function RecurrenceReview({ accessToken }: { accessToken: string }) {
  const [reviews, setReviews] = useState<Review[] | null>(null); const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null); const [scanning, setScanning] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const load = useCallback(async () => { try { const d = await call<{ reviews: Review[] }>("/api/v1/recurrence/reviews?status=pending&limit=50", accessToken); setReviews(d.reviews); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "Could not load reviews."); } }, [accessToken]);
  useEffect(() => { void load(); }, [load]);
  const scan = async () => { setScanning(true); setError(""); setNotice(""); try { const d = await post<{ message: string }>("/api/v1/recurrence/scan", accessToken, {}); setNotice(d.message); await load(); } catch (e) { setError(e instanceof Error ? e.message : "Scan failed."); } finally { setScanning(false); } };
  const decide = async (r: Review, action: "confirm_recurrence" | "dismiss") => {
    const n = (notes[r.id] ?? "").trim();
    if (n.length < 8) { setError("Add at least 8 characters explaining your decision."); return; }
    setBusyId(r.id); setError(""); setNotice("");
    try { const d = await post<{ message: string }>(`/api/v1/recurrence/reviews/${r.id}`, accessToken, { action, notes: n }); setNotice(d.message); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save the decision."); } finally { setBusyId(null); }
  };
  return (
    <div className="wf">
      <p className="wf-info">A recurrence candidate is fresh positive evidence near an incident that was marked resolved about 72 hours or more ago. Distance and timing alone are not proof: compare the original and new evidence, then decide.</p>
      {error && <p className="wf-err" role="alert">{error}</p>}{notice && <p className="wf-ok" role="status">{notice}</p>}
      <div className="wf-bar"><button type="button" className="btn btn-sm" onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={scanning} onClick={() => void scan()}><ScanSearch size={15} aria-hidden="true" /> {scanning ? "Scanning…" : "Scan for recurrences"}</button></div>
      {reviews === null ? <div className="rs-skeleton" role="status" aria-label="Loading" /> : reviews.length === 0 ? <EmptyState icon={ShieldCheck} title="No pending recurrence candidates" text="Run a scan to check resolved incidents for new evidence." /> : (
        <div className="wf-cards">{reviews.map((r) => (
          <article key={r.id} className="wf-card">
            <div className="wf-row"><div><span className="wf-code">{r.incident_code ?? r.incident_id.slice(0, 8)}</span><h3>{r.incident_title}</h3></div><SeverityBadge value={r.severity} /></div>
            <div className="kpi-grid" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))" }}>
              <div className="kpi"><small>Distance</small><b style={{ fontSize: "1.4rem" }}>{Number(r.distance_meters).toFixed(1)} m</b></div>
              <div className="kpi"><small>After resolution</small><b style={{ fontSize: "1.4rem" }}>{Number(r.hours_after_resolution).toFixed(0)} h</b></div></div>
            <dl className="wf-kv"><dt>New sighting</dt><dd>{when(r.sighting_observed_at)}</dd><dt>Location</dt><dd>{Number(r.latitude).toFixed(5)}, {Number(r.longitude).toFixed(5)} · {r.location_source.replace(/_/g, " ")}</dd>
              {r.detector_confidence != null && <><dt>AI confidence</dt><dd>{Math.round(Number(r.detector_confidence) * 100)}%</dd></>}</dl>
            <label className="field">Decision notes (at least 8 characters)<textarea value={notes[r.id] ?? ""} onChange={(e) => setNotes((o) => ({ ...o, [r.id]: e.target.value }))} maxLength={2000} placeholder="Explain whether the evidence supports a recurrence" /></label>
            <div className="wf-actions"><button type="button" className="wf-btn danger" disabled={busyId === r.id} onClick={() => void decide(r, "dismiss")}>Dismiss</button>
              <button type="button" className="wf-btn ok" disabled={busyId === r.id} onClick={() => void decide(r, "confirm_recurrence")}>Confirm recurrence and reopen</button></div>
          </article>))}</div>)}
    </div>
  );
}
