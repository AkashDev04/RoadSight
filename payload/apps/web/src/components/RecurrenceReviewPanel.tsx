import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, ScanSearch, ShieldCheck, XCircle } from "lucide-react";

type Role = "citizen" | "authority" | "contractor" | "platform_admin";
type Review = {
  id: string;
  incident_id: string;
  sighting_id: string;
  distance_meters: number | string;
  hours_after_resolution: number | string;
  status: "pending" | "confirmed" | "dismissed";
  review_notes: string | null;
  created_at: string;
  incident_code: string | null;
  incident_title: string;
  severity: string;
  incident_status: string;
  latitude: number;
  longitude: number;
  resolved_at: string | null;
  sighting_observed_at: string;
  location_source: string;
  detector_confidence: number | string | null;
};
type ApiError = { message?: string; error?: string };
async function api<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers, cache: "no-store" });
  const body = await response.json().catch(() => ({})) as T & ApiError;
  if (!response.ok) throw new Error(body.message ?? body.error ?? `Request failed (${response.status}).`);
  return body;
}

export default function RecurrenceReviewPanel({ accessToken, role }: { accessToken: string | null; role: Role | null }) {
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!accessToken || (role !== "authority" && role !== "platform_admin")) { setReviews([]); return; }
    setLoading(true); setError("");
    try {
      const data = await api<{ reviews: Review[] }>("/api/v1/recurrence/reviews?status=pending&limit=50", accessToken);
      setReviews(data.reviews);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load recurrence reviews."); }
    finally { setLoading(false); }
  }, [accessToken, role]);

  useEffect(() => { void refresh(); }, [refresh]);

  const scan = async () => {
    if (!accessToken) return;
    setScanning(true); setError(""); setNotice("");
    try {
      const data = await api<{ created: number; message: string }>("/api/v1/recurrence/scan", accessToken, { method: "POST" });
      setNotice(`${data.message} New review records: ${data.created}.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The recurrence scan failed."); }
    finally { setScanning(false); }
  };

  const review = async (item: Review, action: "confirm_recurrence" | "dismiss") => {
    if (!accessToken) return;
    const note = (notes[item.id] ?? "").trim();
    if (note.length < 8) { setError("Add at least 8 characters explaining the review decision."); return; }
    setBusyId(item.id); setError(""); setNotice("");
    try {
      const data = await api<{ message: string; incidentReopened?: boolean }>(`/api/v1/recurrence/reviews/${item.id}`, accessToken, {
        method: "POST", body: JSON.stringify({ action, notes: note }),
      });
      setNotice(data.message);
      if (data.incidentReopened) window.dispatchEvent(new CustomEvent("roadsight:incident-updated"));
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save the review decision."); }
    finally { setBusyId(null); }
  };

  if (role !== "authority" && role !== "platform_admin") return null;
  return <section className="recurrence-panel" id="recurrence-reviews" aria-labelledby="recurrence-title">
    <header className="recurrence-header">
      <div className="recurrence-heading"><span className="recurrence-icon"><ScanSearch size={18} /></span><div><span className="recurrence-kicker">MODULE 08 · REPEAT HAZARD REVIEW</span><h2 id="recurrence-title">Possible recurring potholes</h2><p>A scan looks for positive detection evidence at the same resolved incident at least 72 hours later and within 50 metres. Candidates never reopen incidents automatically.</p></div></div>
      <div className="recurrence-actions"><button type="button" onClick={() => void refresh()} disabled={loading || scanning}><RefreshCw size={14} /> Refresh</button><button type="button" className="recurrence-scan" onClick={() => void scan()} disabled={!accessToken || scanning}><ScanSearch size={14} /> {scanning ? "Scanning…" : "Run recurrence scan"}</button></div>
    </header>
    {error && <div className="recurrence-message error"><AlertTriangle size={15} /> {error}</div>}
    {notice && <div className="recurrence-message success"><CheckCircle2 size={15} /> {notice}</div>}
    {loading ? <div className="recurrence-empty">Loading pending recurrence reviews…</div>
      : reviews.length === 0 ? <div className="recurrence-empty"><ShieldCheck size={23} /><strong>No pending recurrence candidates</strong><span>Run a scan to check eligible resolved incidents. Only reports with valid nearby evidence and a positive detection summary are considered.</span></div>
      : <div className="recurrence-list">{reviews.map((item) => <article className="recurrence-card" key={item.id}>
        <div className="recurrence-card-top"><div><strong>{item.incident_code ?? `Incident ${item.incident_id.slice(0, 8)}`}</strong><span>{item.incident_title}</span></div><span className="recurrence-status"><Clock3 size={12} /> Pending review</span></div>
        <div className="recurrence-facts">
          <span><b>{Number(item.distance_meters).toFixed(1)} m</b><small>from original location</small></span>
          <span><b>{Number(item.hours_after_resolution).toFixed(1)} h</b><small>after resolution</small></span>
          <span><b>{new Date(item.sighting_observed_at).toLocaleString()}</b><small>new sighting time</small></span>
          <span><b>{item.severity}</b><small>previous official severity</small></span>
        </div>
        <div className="recurrence-coordinates">Location: {Number(item.latitude).toFixed(6)}, {Number(item.longitude).toFixed(6)} · Source: {item.location_source}</div>
        <label className="recurrence-notes">Review notes (required, 8–2000 characters)
          <textarea value={notes[item.id] ?? ""} onChange={(event) => setNotes((old) => ({ ...old, [item.id]: event.target.value }))} maxLength={2000} rows={2} placeholder="Explain whether the evidence supports a recurrence…" />
        </label>
        <div className="recurrence-card-actions"><button type="button" onClick={() => void review(item, "dismiss")} disabled={busyId === item.id}><XCircle size={14} /> Dismiss candidate</button><button type="button" className="recurrence-confirm" onClick={() => void review(item, "confirm_recurrence")} disabled={busyId === item.id}><CheckCircle2 size={14} /> Confirm &amp; reopen</button></div>
      </article>)}</div>}
    <p className="recurrence-footnote">Confirmation reopens the incident through an auditable human decision. This is not proof of recurrence by distance alone; inspect original and new evidence before confirming.</p>
  </section>;
}
