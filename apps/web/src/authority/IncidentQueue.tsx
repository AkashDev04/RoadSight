import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { EmptyState } from "../shell/ui";
import { call, EvidenceMedia, needsReview, post, SeverityBadge, StatusBadge, useBoard, when, type Box, type Incident } from "../workflow/common";

const NavMap = lazy(() => import("../nav/NavMap"));
type Sighting = {
  id: string; observed_at: string; media_kind: string; media_mime_type: string | null; latitude: number | null; longitude: number | null;
  location_accuracy_m: number | null; location_source: string | null; location_provenance: Record<string, unknown> | null; detector_confidence: number | null;
  detection_summary: { detectionCount?: number; maxConfidence?: number | null; boxes?: Box[]; input?: { width?: number; height?: number }; model?: { device?: string | null; checkpointName?: string | null } } | null;
  match_status: string; match_reason: string | null; matching_confidence: number | null; review_status: string; evidence_available: boolean;
};
type AuditItem = { id: string; action: string; actor_display_name: string | null; actor_role: string | null; occurred_at: string };
const REVIEWABLE = needsReview;
const ASSIGNABLE = (s: string) => s === "verified" || s === "reopened";
const FILTERS = [["review", "Needs review"], ["active", "In progress"], ["all", "All"]] as const;

function locationLabel(s: Sighting): { text: string; verified: boolean } {
  const p = s.location_provenance ?? {};
  if (s.location_source === "device_gps" && p.captureWorkflow === "live_camera") return { text: "Live-camera device GPS, freshness validated by server", verified: true };
  if (s.location_source === "device_gps") return { text: "Device GPS entered with the report", verified: false };
  if (s.location_source === "exif") return { text: "GPS from photo metadata (EXIF)", verified: false };
  if (s.location_source === "manual_pin") return { text: "Pin placed manually by the reporter", verified: false };
  return { text: "Location unknown or unverified", verified: false };
}

export default function IncidentQueue({ accessToken }: { accessToken: string }) {
  const { board, loading, busy, error, notice, act, setError } = useBoard(accessToken);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("review");
  const [q, setQ] = useState(""); const [sel, setSel] = useState<string | null>(null);
  const [sightings, setSightings] = useState<Sighting[] | null>(null); const [audit, setAudit] = useState<AuditItem[] | null>(null);
  const [severity, setSeverity] = useState("moderate"); const [notes, setNotes] = useState(""); const [org, setOrg] = useState("");
  const [contractor, setContractor] = useState(""); const [priority, setPriority] = useState("normal"); const [due, setDue] = useState("");

  const list = useMemo(() => (board?.incidents ?? []).filter((i) => {
    if (filter === "review" && !REVIEWABLE(i.status)) return false;
    if (filter === "active" && REVIEWABLE(i.status)) return false;
    const t = q.trim().toLowerCase(); return !t || `${i.incident_code ?? ""} ${i.title}`.toLowerCase().includes(t);
  }), [board, filter, q]);
  const inc: Incident | undefined = board?.incidents.find((i) => i.id === sel);

  useEffect(() => {
    setSightings(null); setAudit(null); setNotes(""); if (!sel) return;
    let dead = false;
    call<{ sightings: Sighting[] }>(`/api/v1/incidents/${sel}/sightings`, accessToken).then((d) => { if (!dead) setSightings(d.sightings); }).catch((e) => { if (!dead) setError(e.message); });
    return () => { dead = true; };
  }, [sel, accessToken, setError]);

  const loadAudit = () => call<{ items: AuditItem[] }>(`/api/v1/incidents/${sel}/audit`, accessToken).then((d) => setAudit(d.items)).catch((e) => setError(e.message));
  const adminOrg = board?.role === "platform_admin" ? (org || inc?.authority_organization_id || undefined) : undefined;
  const review = (action: "verify" | "reject" | "request_more_evidence") => {
    if (!inc) return;
    if (action === "reject" && notes.trim().length < 8) { setError("Give a rejection reason of at least 8 characters."); return; }
    if (action === "reject" && !window.confirm("Reject this incident? The reporter will be notified.")) return;
    if (action === "verify" && board?.role === "platform_admin" && !adminOrg) { setError("Choose the accountable municipality first."); return; }
    void act(action === "verify" ? "Incident verified with your official severity." : action === "reject" ? "Incident rejected." : "More evidence requested.",
      () => post(`/api/v1/incidents/${inc.id}/review`, accessToken, { action, severity: action === "verify" ? severity : undefined, notes: notes.trim() || undefined, rejectionReason: action === "reject" ? notes.trim() : undefined, authorityOrganizationId: adminOrg }));
  };
  const assign = () => {
    if (!inc || !contractor) { setError("Choose a contractor first."); return; }
    void act("Work order created and the contractor notified.", () => post(`/api/v1/incidents/${inc.id}/work-orders`, accessToken, { contractorUserId: contractor, priority, dueAt: due ? new Date(due).toISOString() : undefined, authorityOrganizationId: adminOrg ?? undefined }));
  };

  if (loading) return <div className="rs-skeleton" role="status" aria-label="Loading incidents" />;
  return (
    <div className="wf">
      {error && <p className="wf-err" role="alert">{error}</p>}{notice && <p className="wf-ok" role="status">{notice}</p>}
      <div className="wf-bar">
        {FILTERS.map(([id, label]) => <button key={id} type="button" className="wf-chip" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label} <span className="wf-count">{id === "review" ? (board?.incidents ?? []).filter((i) => REVIEWABLE(i.status)).length : id === "active" ? (board?.incidents ?? []).filter((i) => !REVIEWABLE(i.status) && i.status !== "resolved" && i.status !== "rejected").length : board?.incidents.length ?? 0}</span></button>)}
        <input className="wf-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or title" aria-label="Search incidents" />
      </div>
      <div className="wf-split wf-queue" data-sel={inc ? "true" : "false"}>
        <div className="wf-list" role="list" aria-label="Incidents">
          {list.length === 0 && <EmptyState icon={Inbox} title={filter === "review" ? "Nothing waiting for review" : "No incidents match"} text={filter === "review" ? "New citizen reports will appear here." : "Try a different filter or search."} />}
          {list.map((i) => (
            <button key={i.id} type="button" role="listitem" className="wf-item" aria-current={i.id === sel} onClick={() => setSel(i.id)}>
              <div className="wf-row"><span className="wf-code">{i.incident_code ?? `INC-${i.id.slice(0, 8)}`}</span><StatusBadge value={i.status} /></div>
              <p className="wf-title">{i.title}</p>
              <div className="wf-row"><SeverityBadge value={i.severity} /><span className="wf-note">{i.sighting_count} sighting{i.sighting_count === 1 ? "" : "s"}{i.pending_sighting_count > 0 ? ` · ${i.pending_sighting_count} pending` : ""}</span></div>
            </button>))}
        </div>

        {!inc ? (
          <div className="wf-map wf-map-big"><Suspense fallback={<div className="wf-empty">Loading map…</div>}>
            <NavMap position={null} follow={false} headingUp={false} route={null} destination={null} onUserMove={() => undefined} onTap={() => undefined} onSelect={setSel}
              hazards={list.map((i) => ({ id: i.id, lng: i.longitude, lat: i.latitude, severity: i.severity === "unassessed" ? null : i.severity, kind: REVIEWABLE(i.status) ? "candidate" as const : "reviewed" as const }))} /></Suspense>
            <p className="wf-map-hint">Click a marker or choose an incident from the list.</p></div>
        ) : (
          <div className="wf-card wf-detail" aria-label="Incident review">
            <button type="button" className="btn btn-ghost btn-sm wf-back" onClick={() => setSel(null)}>← Back to map overview</button>
            <div className="wf-map wf-map-mini"><Suspense fallback={<div className="wf-empty">Loading map…</div>}>
              <NavMap position={null} follow={false} headingUp={false} route={null} destination={[inc.longitude, inc.latitude]} focus={[inc.longitude, inc.latitude]} onUserMove={() => undefined} onTap={() => undefined}
                hazards={list.map((i) => ({ id: i.id, lng: i.longitude, lat: i.latitude, severity: i.severity === "unassessed" ? null : i.severity, kind: REVIEWABLE(i.status) ? "candidate" as const : "reviewed" as const }))} /></Suspense></div>
            <div className="wf-row"><div><span className="wf-code">{inc.incident_code}</span><h2>{inc.title}</h2></div><div className="wf-actions"><SeverityBadge value={inc.severity} /><StatusBadge value={inc.status} /></div></div>
            <p className="wf-info">AI detections are candidates. Official severity is set only by you; detector confidence is not severity.</p>
            <dl className="wf-kv"><dt>Location</dt><dd>{inc.latitude.toFixed(5)}, {inc.longitude.toFixed(5)} · <a href={`https://www.openstreetmap.org/?mlat=${inc.latitude}&mlon=${inc.longitude}#map=18/${inc.latitude}/${inc.longitude}`} target="_blank" rel="noreferrer">open map</a></dd></dl>

            <div className="wf-review">
              <div className="wf-review-main">
            <h3>Evidence ({sightings?.length ?? "…"})</h3>
            {sightings === null && <div className="rs-skeleton" role="status" aria-label="Loading evidence" />}
            {sightings?.length === 0 && <p className="wf-note">No stored sightings for this incident.</p>}
            {sightings?.map((s) => {
              const loc = locationLabel(s), sum = s.detection_summary, dims = sum?.input?.width && sum.input.height ? { width: sum.input.width, height: sum.input.height } : null;
              return (
                <div key={s.id} className="wf-sighting">
                  {s.evidence_available ? <EvidenceMedia url={`/api/v1/incidents/${inc.id}/sightings/${s.id}/evidence`} token={accessToken} mime={s.media_mime_type} alt="Original reported evidence with detector boxes" boxes={sum?.boxes} dims={dims} /> : <div className="wf-media wf-media-empty">No stored file</div>}
                  <dl className="wf-kv">
                    <dt>Observed</dt><dd>{when(s.observed_at)}</dd>
                    <dt>Location</dt><dd>{loc.text}{s.location_accuracy_m != null ? ` · ±${Math.round(s.location_accuracy_m)} m` : ""}{!loc.verified && <><br /><small className="wf-note">Not independently verified</small></>}</dd>
                    <dt>AI candidates</dt><dd>{sum?.detectionCount ?? 0}{sum?.maxConfidence != null ? ` · top ${Math.round(sum.maxConfidence * 100)}%` : ""}{sum?.model?.device ? ` · ${sum.model.device}` : ""}</dd>
                    <dt>Match</dt><dd>{s.match_status.replace(/_/g, " ")}{s.matching_confidence != null ? ` · ${Math.round(s.matching_confidence * 100)}%` : ""}{s.match_reason ? <><br /><small className="wf-note">{s.match_reason}</small></> : null}</dd>
                    <dt>Sighting review</dt><dd>{s.review_status}</dd>
                  </dl>
                </div>);
            })}

            <details onToggle={(e) => { if ((e.target as HTMLDetailsElement).open && !audit) void loadAudit(); }}><summary>Audit history</summary>
              {audit === null ? <p className="wf-note">Loading…</p> : audit.length === 0 ? <p className="wf-note">No audit events.</p> : <ul>{audit.map((a) => <li key={a.id}>{when(a.occurred_at)} · {a.action.replace(/[._]/g, " ")} · {a.actor_display_name ?? "system"}</li>)}</ul>}
            </details>
              </div>
              <aside className="wf-decide" aria-label="Decision">
            {REVIEWABLE(inc.status) && (
              <div className="wf-form" aria-label="Review decision"><h3>Decision</h3>
                <label>Official severity (used if you verify)<select value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="minor">Minor</option><option value="moderate">Moderate</option><option value="severe">Severe</option></select></label>
                {board?.role === "platform_admin" && !inc.authority_organization_id && <label>Accountable municipality<select value={org} onChange={(e) => setOrg(e.target.value)}><option value="">Choose…</option>{board.municipalityOrganizations.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>}
                <label>Notes (required to reject, min 8 characters)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
                <div className="wf-actions"><button type="button" className="wf-btn ok" disabled={busy} onClick={() => review("verify")}>Verify hazard</button>
                  <button type="button" className="wf-btn" disabled={busy} onClick={() => review("request_more_evidence")}>Need more evidence</button>
                  <button type="button" className="wf-btn danger" disabled={busy} onClick={() => review("reject")}>Reject</button></div>
              </div>)}

            {ASSIGNABLE(inc.status) && (
              <div className="wf-form" aria-label="Assign repair"><h3>Assign repair</h3>
                <label>Contractor<select value={contractor} onChange={(e) => setContractor(e.target.value)}><option value="">Choose…</option>{board?.contractors.map((c) => <option key={c.id} value={c.id}>{c.display_name} · {c.organization_name}</option>)}</select></label>
                <label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label>
                <label>Due by (optional)<input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></label>
                <div className="wf-actions"><button type="button" className="wf-btn primary" disabled={busy} onClick={assign}>Create work order</button></div>
              </div>)}


                {!REVIEWABLE(inc.status) && !ASSIGNABLE(inc.status) && <p className="wf-note">No decision is needed for this incident right now.</p>}
              </aside>
            </div>
          </div>)}
      </div>
    </div>
  );
}
