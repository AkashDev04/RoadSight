import { useMemo, useState } from "react";
import { call, EvidenceMedia, post, SeverityBadge, StatusBadge, useBoard, when, type WorkOrder } from "./common";

type Mode = "authority" | "contractor";
const GROUPS: Record<Mode, Array<[string, string, string[] | null]>> = {
  contractor: [["todo", "To do", ["assigned", "accepted", "in_progress", "rework_required"]], ["review", "Awaiting verification", ["repair_submitted"]], ["done", "Completed", ["verified", "cancelled", "rejected"]], ["all", "All", null]],
  authority: [["review", "Verify repairs", ["repair_submitted"]], ["active", "In progress", ["assigned", "accepted", "in_progress", "rework_required"]], ["done", "Completed", ["verified", "cancelled", "rejected"]], ["all", "All", null]],
};

const STEPS: Array<[string, string]> = [["assigned", "Assigned"], ["accepted", "Accepted"], ["in_progress", "Repairing"], ["repair_submitted", "Submitted"], ["verified", "Verified"]];
function Stepper({ status }: { status: string }) {
  if (["cancelled", "rejected", "open"].includes(status)) return null;
  const idx = status === "rework_required" ? 2 : STEPS.findIndex(([k]) => k === status);
  return (
    <ol className="wf-stepper" aria-label="Progress">
      {STEPS.map(([k, label], i) => <li key={k} data-state={i < idx || status === "verified" ? "done" : i === idx ? (status === "rework_required" ? "rework" : "now") : "todo"} aria-current={i === idx ? "step" : undefined}><i>{i < idx || status === "verified" ? "\u2713" : i + 1}</i><span>{status === "rework_required" && i === idx ? "Rework" : label}</span></li>)}
    </ol>
  );
}

function OrderCard({ o, mode, token, busy, run, fail }: { o: WorkOrder; mode: Mode; token: string; busy: boolean; run: (ok: string, fn: () => Promise<unknown>) => Promise<boolean>; fail: (m: string) => void }) {
  const [notes, setNotes] = useState(""); const [file, setFile] = useState<File | null>(null);
  const act = (action: string, ok: string, min = 0) => {
    if (notes.trim().length < min) { fail(`Add at least ${min} characters of notes for this action.`); return; }
    void run(ok, () => post(`/api/v1/work-orders/${o.id}/action`, token, { action, notes: notes.trim() || undefined })).then((s) => { if (s) setNotes(""); });
  };
  const upload = () => {
    if (!file) return; const f = new FormData(); f.append("file", file);
    void run("Repair photo uploaded.", () => call(`/api/v1/work-orders/${o.id}/evidence`, token, { method: "POST", body: f })).then((s) => { if (s) setFile(null); });
  };
  const hasEvidence = o.repair_evidence.length > 0;
  return (
    <article className="wf-card" aria-label={o.work_order_code}>
      <div className="wf-row"><div><span className="wf-code">{o.work_order_code} · {o.incident_code ?? "incident"}</span><h3>{o.incident_title}</h3></div>
        <div className="wf-actions"><SeverityBadge value={o.incident_severity} /><StatusBadge value={o.status} /></div></div>
      <Stepper status={o.status} />
      <dl className="wf-kv">
        <dt>Priority</dt><dd style={{ textTransform: "capitalize" }}>{o.priority}</dd>
        <dt>Due</dt><dd>{when(o.due_at)}{o.is_overdue && <span className="wf-overdue"> · overdue</span>}</dd>
        {mode === "authority" && <><dt>Contractor</dt><dd>{o.contractor_display_name ?? "–"} · {o.contractor_organization_name ?? "–"}</dd></>}
        {o.rework_count > 0 && <><dt>Rework rounds</dt><dd>{o.rework_count}</dd></>}
        {o.repair_notes && <><dt>Repair notes</dt><dd>{o.repair_notes}</dd></>}
        {o.verification_notes && <><dt>Authority notes</dt><dd>{o.verification_notes}</dd></>}
      </dl>
      {hasEvidence && <div className="wf-thumbs">{o.repair_evidence.map((e) => <EvidenceMedia key={e.id} url={e.downloadUrl} token={token} mime={e.mimeType} alt={`Repair evidence ${e.originalFilename}`} />)}</div>}

      {mode === "contractor" && <>
        {o.status === "assigned" && <div className="wf-actions"><button type="button" className="wf-btn primary" disabled={busy} onClick={() => act("accept", "Work accepted.")}>Accept work</button></div>}
        {o.status === "accepted" && <div className="wf-actions"><button type="button" className="wf-btn primary" disabled={busy} onClick={() => act("start", "Repair started.")}>Start repair</button></div>}
        {o.status === "rework_required" && <p className="wf-err">Rework requested. Read the authority notes, then start again.</p>}
        {o.status === "rework_required" && <div className="wf-actions"><button type="button" className="wf-btn primary" disabled={busy} onClick={() => act("start", "Rework started.")}>Start rework</button></div>}
        {o.status === "in_progress" && (
          <div className="wf-form">
            <label>Repair photo (JPEG, PNG or WebP)<input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
            <div className="wf-actions"><button type="button" className="wf-btn" disabled={busy || !file} onClick={upload}>Upload photo</button></div>
            <label>Repair notes (at least 20 characters)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
            <div className="wf-actions"><button type="button" className="wf-btn ok" disabled={busy || !hasEvidence} onClick={() => act("submit_repair", "Repair submitted for verification.", 20)}>Submit repair</button></div>
            {!hasEvidence && <p className="wf-note">Upload at least one repair photo before submitting.</p>}
          </div>)}
        {o.status === "repair_submitted" && <p className="wf-info">Submitted. The municipality verifies repairs independently; you cannot verify your own work.</p>}
      </>}

      {mode === "authority" && <>
        {o.status === "repair_submitted" && (
          <div className="wf-form"><h3>Verify repair</h3>
            <label>Notes (at least 8 characters)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} /></label>
            <div className="wf-actions"><button type="button" className="wf-btn ok" disabled={busy} onClick={() => act("verify", "Repair verified. The incident is resolved.", 8)}>Verify repair</button>
              <button type="button" className="wf-btn danger" disabled={busy} onClick={() => act("request_rework", "Rework requested.", 8)}>Request rework</button></div></div>)}
        {["open", "assigned", "accepted", "rework_required"].includes(o.status) && (
          <div className="wf-form"><label>Reason to cancel (at least 8 characters)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <div className="wf-actions"><button type="button" className="wf-btn danger" disabled={busy} onClick={() => { if (window.confirm("Cancel this work order?")) act("cancel", "Work order cancelled.", 8); }}>Cancel work order</button></div></div>)}
        {o.status === "verified" && o.incident_status === "resolved" && (
          <div className="wf-form"><label>Reopen with reason (at least 8 characters)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
            <div className="wf-actions"><button type="button" className="wf-btn" disabled={busy} onClick={() => { if (notes.trim().length < 8) { fail("Give a reason of at least 8 characters."); return; } void run("Incident reopened.", () => post(`/api/v1/incidents/${o.incident_id}/reopen`, token, { reason: notes.trim() })); }}>Reopen incident</button></div></div>)}
      </>}
    </article>
  );
}

export default function WorkOrderBoard({ accessToken, mode }: { accessToken: string; mode: Mode }) {
  const { board, loading, busy, error, notice, act, setError } = useBoard(accessToken);
  const [group, setGroup] = useState(GROUPS[mode][0][0]);
  const statuses = GROUPS[mode].find((g) => g[0] === group)?.[2] ?? null;
  const orders = useMemo(() => (board?.workOrders ?? []).filter((o) => !statuses || statuses.includes(o.status)), [board, statuses]);
  if (loading) return <div className="rs-skeleton" role="status" aria-label="Loading work orders" />;
  return (
    <div className="wf">
      {error && <p className="wf-err" role="alert">{error}</p>}{notice && <p className="wf-ok" role="status">{notice}</p>}
      <div className="wf-bar">{GROUPS[mode].map(([id, label, st]) => {
        const n = st ? (board?.workOrders ?? []).filter((o) => st.includes(o.status)).length : (board?.workOrders.length ?? 0);
        return <button key={id} type="button" className="wf-chip" aria-pressed={group === id} onClick={() => setGroup(id)}>{label} ({n})</button>;
      })}</div>
      {orders.length === 0 && <div className="wf-empty">{mode === "contractor" ? "No work in this list. Assigned jobs from your municipality appear here." : "No work orders in this list."}</div>}
      <div className="wf-cards">{orders.map((o) => <OrderCard key={o.id} o={o} mode={mode} token={accessToken} busy={busy} run={act} fail={setError} />)}</div>
    </div>
  );
}
