import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertCircle, Bell, CheckCircle2, ClipboardCheck, Clock3, FileImage,
  RefreshCw, ShieldCheck, Truck, UploadCloud, Wrench,
} from "lucide-react";
import "./WorkflowsPanel.css";

type Role = "citizen" | "authority" | "contractor" | "platform_admin";
type Incident = {
  id: string; incident_code: string | null; title: string; description: string | null;
  severity: string; status: string; latitude: number; longitude: number;
  authority_organization_id: string | null; sighting_count: number; pending_sighting_count: number;
};
type Contractor = { id: string; display_name: string; email: string; organization_id: string; organization_name: string };
type Municipality = { id: string; name: string };
type RepairEvidence = { id: string; mimeType: string; sizeBytes: number; originalFilename: string; uploadedAt: string; downloadUrl: string };
type WorkOrder = {
  id: string; work_order_code: string; incident_id: string; status: string; priority: string; due_at: string | null;
  repair_notes: string | null; verification_notes: string | null; rework_count: number; is_overdue: boolean;
  incident_code: string | null; incident_title: string; incident_severity: string; incident_status: string;
  contractor_display_name: string | null; contractor_organization_name: string | null; repair_evidence: RepairEvidence[]; updated_at: string;
};
type Notification = { id: string; title: string; message: string; notification_type: string; read_at: string | null; created_at: string; entity_type: string; entity_id: string };
type Board = { role: Role; organizationId: string | null; incidents: Incident[]; contractors: Contractor[]; municipalityOrganizations: Municipality[]; workOrders: WorkOrder[]; notifications: Notification[]; note?: string };

const severityOptions = ["minor", "moderate", "severe"] as const;
const api = async <T,>(url: string, token: string, init?: RequestInit): Promise<T> => {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers, cache: "no-store" });
  const body = await response.json().catch(() => ({})) as { message?: string; error?: string } & T;
  if (!response.ok) throw new Error(body.message ?? body.error ?? `Request failed (${response.status})`);
  return body as T;
};

export default function WorkflowsPanel({ accessToken }: { accessToken: string | null }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [severities, setSeverities] = useState<Record<string, string>>({});
  const [contractorChoices, setContractorChoices] = useState<Record<string, string>>({});
  const [authorityOrganizationChoices, setAuthorityOrganizationChoices] = useState<Record<string, string>>({});
  const [priorities, setPriorities] = useState<Record<string, string>>({});
  const [dueDates, setDueDates] = useState<Record<string, string>>({});
  const [workflowNotes, setWorkflowNotes] = useState<Record<string, string>>({});
  const [repairFiles, setRepairFiles] = useState<Record<string, File | undefined>>({});
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const previewUrlsRef = useRef<Record<string, string>>({});

  const refresh = useCallback(async (quiet = false) => {
    if (!accessToken) { setBoard(null); setError(null); setNotice(null); return; }
    if (!quiet) setBusy(true);
    setError(null);
    try {
      const data = await api<Board>("/api/v1/workflows/board", accessToken);
      setBoard(data);
      setContractorChoices((previous) => {
        const next = { ...previous };
        for (const incident of data.incidents) {
          if (!next[incident.id] && data.contractors[0]) next[incident.id] = data.contractors[0].id;
        }
        return next;
      });
      setAuthorityOrganizationChoices((previous) => {
        const next = { ...previous };
        for (const incident of data.incidents) {
          const defaultOrg = incident.authority_organization_id;
          if (!next[incident.id] && defaultOrg) next[incident.id] = defaultOrg;
        }
        return next;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load the workflow board.");
      setBoard(null);
    } finally {
      if (!quiet) setBusy(false);
    }
  }, [accessToken]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => () => { for (const url of Object.values(previewUrlsRef.current)) URL.revokeObjectURL(url); }, []);

  const unreadCount = useMemo(() => board?.notifications.filter((item) => !item.read_at).length ?? 0, [board]);
  const doAction = async (message: string, action: () => Promise<unknown>, updateIncidentData = false) => {
    if (!accessToken) return;
    setBusy(true); setError(null); setNotice(null);
    try { await action(); if (updateIncidentData) window.dispatchEvent(new CustomEvent("roadsight:incident-updated")); setNotice(message); await refresh(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The workflow action failed."); }
    finally { setBusy(false); }
  };

  const reviewIncident = (incident: Incident, action: "verify" | "reject" | "request_more_evidence") => {
    if (!accessToken) return;
    const notes = action === "reject" ? window.prompt("Reason for rejecting this incident (at least 8 characters):")
      : action === "request_more_evidence" ? window.prompt("What additional review or evidence is needed?") : null;
    if (action !== "verify" && (!notes || notes.trim().length < 8)) return;
    const severity = severities[incident.id] ?? "moderate";
    const authorityOrganizationId = board?.role === "platform_admin" ? authorityOrganizationChoices[incident.id] : undefined;
    void doAction(`Incident ${incident.incident_code ?? incident.id.slice(0, 8)} review recorded.`, () => api(
      `/api/v1/incidents/${incident.id}/review`, accessToken,
      { method: "POST", body: JSON.stringify({ action, severity: action === "verify" ? severity : undefined, notes: notes || undefined, rejectionReason: action === "reject" ? notes : undefined, authorityOrganizationId }) },
    ), true);
  };

  const createWorkOrder = (incident: Incident) => {
    if (!accessToken) return;
    const contractorUserId = contractorChoices[incident.id];
    if (!contractorUserId) { setError("Select an active contractor before assigning this incident."); return; }
    const dueAt = dueDates[incident.id] ? new Date(dueDates[incident.id]).toISOString() : undefined;
    void doAction(`Work order created for ${incident.incident_code ?? "incident"}.`, () => api(
      `/api/v1/incidents/${incident.id}/work-orders`, accessToken,
      { method: "POST", body: JSON.stringify({ contractorUserId, priority: priorities[incident.id] ?? "normal", dueAt,
        authorityOrganizationId: board?.role === "platform_admin" ? authorityOrganizationChoices[incident.id] ?? incident.authority_organization_id : undefined }) },
    ), true);
  };

  const actionOrder = (order: WorkOrder, action: string) => {
    if (!accessToken) return;
    const notes = workflowNotes[order.id] ?? "";
    if (["submit_repair", "verify", "request_rework", "cancel"].includes(action) && notes.trim().length < (action === "submit_repair" ? 20 : 8)) {
      setError(action === "submit_repair" ? "Add at least 20 characters of repair notes before submitting." : "Add at least 8 characters of notes for this action."); return;
    }
    void doAction(`${order.work_order_code} moved to the next workflow state.`, () => api(
      `/api/v1/work-orders/${order.id}/action`, accessToken,
      { method: "POST", body: JSON.stringify({ action, notes: notes.trim() || undefined }) },
    ), true);
  };

  const uploadEvidence = async (order: WorkOrder) => {
    if (!accessToken) return;
    const file = repairFiles[order.id];
    if (!file) { setError("Choose a repair photo first."); return; }
    const form = new FormData(); form.append("file", file);
    await doAction("Repair evidence uploaded. Submit repair when the notes and photos are ready.", () => api(
      `/api/v1/work-orders/${order.id}/evidence`, accessToken, { method: "POST", body: form },
    ));
  };

  const showEvidence = async (order: WorkOrder, item: RepairEvidence) => {
    if (!accessToken) return;
    const key = `${order.id}:${item.id}`;
    if (previewUrls[key]) { window.open(previewUrls[key], "_blank", "noopener,noreferrer"); return; }
    try {
      const response = await fetch(item.downloadUrl, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
      if (!response.ok) throw new Error("This repair image is unavailable or you do not have access to it.");
      const url = URL.createObjectURL(await response.blob());
      previewUrlsRef.current[key] = url;
      setPreviewUrls((old) => ({ ...old, [key]: url }));
      setNotice("Repair photo loaded into this browser session. Click its evidence link again to open the preview.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not open repair evidence."); }
  };

  const reopenIncident = (order: WorkOrder) => {
    if (!accessToken) return;
    const reason = window.prompt("Why must this resolved hazard be reopened? (at least 8 characters):");
    if (!reason || reason.trim().length < 8) return;
    void doAction(`${order.incident_code ?? "Incident"} reopened for a new repair cycle.`, () => api(
      `/api/v1/incidents/${order.incident_id}/reopen`, accessToken,
      { method: "POST", body: JSON.stringify({ reason: reason.trim() }) },
    ), true);
  };

  const runSlaScan = () => {
    if (!accessToken) return;
    void doAction("SLA scan complete. Any overdue reminders are now in notifications.", () => api("/api/v1/platform/sla-scan", accessToken, { method: "POST", body: JSON.stringify({ limit: 100 }) }));
  };
  const markRead = (item: Notification) => {
    if (!accessToken || item.read_at) return;
    void doAction("Notification marked read.", () => api(`/api/v1/notifications/${item.id}/read`, accessToken, { method: "POST", body: JSON.stringify({}) }));
  };

  if (!accessToken) return <section className="panel workflow-panel" id="workflows"><div className="panel-header"><div><div className="panel-title">Authority & contractor workflows</div><div className="panel-subtitle">Review road hazards, assign repairs, and verify submitted evidence</div></div><ShieldCheck size={19} /></div><div className="workflow-empty"><ClipboardCheck size={28} /><strong>Sign in to access workflows</strong><span>Authority, contractor, and platform-admin accounts will see actions based on their role. Citizens cannot change official incident or repair states.</span></div></section>;

  return <section className="panel workflow-panel" id="workflows">
    <div className="panel-header workflow-header"><div><div className="panel-title">Authority & contractor workflows</div><div className="panel-subtitle">Human review Â· repair assignment Â· evidence-based closure</div></div><div className="workflow-header-actions"><span className="workflow-role">{board?.role?.replace("_", " ") ?? "Loading role"}</span><button className="text-button" onClick={() => void refresh()} disabled={busy}><RefreshCw size={13} /> Refresh</button></div></div>
    {error && <div className="workflow-alert error"><AlertCircle size={16} /><span>{error}</span></div>}
    {notice && <div className="workflow-alert success"><CheckCircle2 size={16} /><span>{notice}</span></div>}
    {board?.note && <div className="workflow-note"><ShieldCheck size={15} /> {board.note}</div>}
    {board && (board.role === "authority" || board.role === "platform_admin") && <div className="workflow-section"><div className="workflow-section-title"><ClipboardCheck size={17} /><div><strong>Incident review queue</strong><span>Verify the hazard and set official severity, or reject/request additional evidence.</span></div><span className="workflow-count">{board.incidents.length}</span></div>
      {board.incidents.length === 0 ? <div className="workflow-empty compact">No incidents currently need authority workflow attention.</div> : <div className="workflow-cards">{board.incidents.map((incident) => <article className="workflow-card" key={incident.id}>
        <div className="workflow-card-top"><div><div className="workflow-code">{incident.incident_code ?? `INC-${incident.id.slice(0, 8)}`}</div><h3>{incident.title}</h3></div><span className={`workflow-status status-${incident.status}`}>{incident.status.replace(/_/g, " ")}</span></div>
        <p className="workflow-card-description">{incident.description || "No reporter description was supplied."}</p>
        <div className="workflow-meta"><span><MapPinTiny /> {Number(incident.latitude).toFixed(5)}, {Number(incident.longitude).toFixed(5)}</span><span><FileImage size={14} /> {incident.sighting_count} sightings Â· {incident.pending_sighting_count} pending</span><span><Activity size={14} /> Severity: {incident.severity}</span></div>
        {incident.status !== "verified" && incident.status !== "assigned" && incident.status !== "in_progress" && incident.status !== "awaiting_verification" && incident.status !== "reopened" ? <div className="workflow-actions review-actions">{board.role === "platform_admin" && <label>Accountable municipality<select value={authorityOrganizationChoices[incident.id] ?? incident.authority_organization_id ?? ""} onChange={(e) => setAuthorityOrganizationChoices((old) => ({ ...old, [incident.id]: e.target.value }))}><option value="">Choose municipality</option>{board.municipalityOrganizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select></label>}<label>Official severity <select value={severities[incident.id] ?? "moderate"} onChange={(e) => setSeverities((old) => ({ ...old, [incident.id]: e.target.value }))}>{severityOptions.map((s) => <option key={s} value={s}>{s}</option>)}</select></label><button className="primary-button" disabled={busy || (board.role === "platform_admin" && !authorityOrganizationChoices[incident.id] && !incident.authority_organization_id)} onClick={() => reviewIncident(incident, "verify")}><CheckCircle2 size={14} /> Verify hazard</button><button className="subtle-button" disabled={busy || (board.role === "platform_admin" && !authorityOrganizationChoices[incident.id] && !incident.authority_organization_id)} onClick={() => reviewIncident(incident, "request_more_evidence")}>Request evidence</button><button className="danger-button" disabled={busy} onClick={() => reviewIncident(incident, "reject")}>Reject</button></div> : null}
        {incident.status === "verified" || incident.status === "reopened" ? <div className="workflow-actions assignment-actions">{board.role === "platform_admin" && <label>Accountable municipality<select value={authorityOrganizationChoices[incident.id] ?? incident.authority_organization_id ?? ""} onChange={(e) => setAuthorityOrganizationChoices((old) => ({ ...old, [incident.id]: e.target.value }))}><option value="">Choose municipality</option>{board.municipalityOrganizations.map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select></label>}<label>Contractor<select value={contractorChoices[incident.id] ?? ""} onChange={(e) => setContractorChoices((old) => ({ ...old, [incident.id]: e.target.value }))}><option value="">Choose active contractor</option>{board.contractors.map((c) => <option key={c.id} value={c.id}>{c.display_name} Â· {c.organization_name}</option>)}</select></label><label>Priority<select value={priorities[incident.id] ?? "normal"} onChange={(e) => setPriorities((old) => ({ ...old, [incident.id]: e.target.value }))}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label>Due date (optional)<input type="datetime-local" value={dueDates[incident.id] ?? ""} onChange={(e) => setDueDates((old) => ({ ...old, [incident.id]: e.target.value }))} /></label><button className="primary-button" disabled={busy || !board.contractors.length || (board.role === "platform_admin" && !authorityOrganizationChoices[incident.id] && !incident.authority_organization_id)} onClick={() => createWorkOrder(incident)}><Truck size={14} /> Assign repair</button></div> : null}
      </article>)}</div>}
    </div>}

    {board && <div className="workflow-section"><div className="workflow-section-title"><Wrench size={17} /><div><strong>Work orders</strong><span>Contractors submit repair photos and notes; authorities verify or request rework.</span></div><span className="workflow-count">{board.workOrders.length}</span></div>
      {board.workOrders.length === 0 ? <div className="workflow-empty compact">No work orders are visible to this account yet.</div> : <div className="workflow-cards">{board.workOrders.map((order) => <article className="workflow-card" key={order.id}>
        <div className="workflow-card-top"><div><div className="workflow-code">{order.work_order_code}</div><h3>{order.incident_title}</h3><div className="workflow-subcode">{order.incident_code ?? order.incident_id.slice(0, 8)} Â· {order.contractor_organization_name ?? "Contractor organization"}</div></div><div className="workflow-status-stack"><span className={`workflow-status status-${order.status}`}>{order.status.replace(/_/g, " ")}</span>{order.is_overdue && <span className="overdue-flag"><Clock3 size={12} /> OVERDUE</span>}</div></div>
        <div className="workflow-meta"><span><Activity size={14} /> Priority: {order.priority}</span><span><Clock3 size={14} /> Due: {order.due_at ? new Date(order.due_at).toLocaleString() : "Not set"}</span><span><FileImage size={14} /> {order.repair_evidence?.length ?? 0} repair images</span></div>
        {order.repair_notes && <div className="workflow-notes"><strong>Repair notes</strong><p>{order.repair_notes}</p></div>}
        {order.verification_notes && <div className="workflow-notes"><strong>Latest authority note</strong><p>{order.verification_notes}</p></div>}
        {(order.repair_evidence ?? []).length > 0 && <div className="repair-evidence-list">{order.repair_evidence.map((evidence) => <button type="button" className="evidence-link" key={evidence.id} onClick={() => void showEvidence(order, evidence)}><FileImage size={14} /> {evidence.originalFilename || "Repair photo"} Â· {Math.ceil(evidence.sizeBytes / 1024)} KB</button>)}</div>}
        {board.role === "contractor" && <div className="workflow-actions contractor-actions">
          {order.status === "assigned" && <button className="primary-button" disabled={busy} onClick={() => actionOrder(order, "accept")}><CheckCircle2 size={14} /> Accept work</button>}
          {order.status === "accepted" && <button className="primary-button" disabled={busy} onClick={() => actionOrder(order, "start")}><Wrench size={14} /> Start repair</button>}
          {(order.status === "in_progress" || order.status === "rework_required") && <><label className="file-picker"><UploadCloud size={14} /> Choose repair photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setRepairFiles((old) => ({ ...old, [order.id]: e.target.files?.[0] }))} /></label><span className="selected-file">{repairFiles[order.id]?.name ?? "No file selected"}</span><button className="subtle-button" disabled={busy || !repairFiles[order.id]} onClick={() => void uploadEvidence(order)}>Upload evidence</button><label className="notes-field">Repair notes<textarea value={workflowNotes[order.id] ?? ""} onChange={(e) => setWorkflowNotes((old) => ({ ...old, [order.id]: e.target.value }))} placeholder="Describe work completed, materials used, and location of repair (20+ characters)." rows={3} /></label><button className="primary-button" disabled={busy || (order.repair_evidence?.length ?? 0) === 0} onClick={() => actionOrder(order, "submit_repair")}><ClipboardCheck size={14} /> Submit repair for verification</button></>}
        </div>}
        {(board.role === "authority" || board.role === "platform_admin") && order.status === "verified" && order.incident_status === "resolved" && <div className="workflow-actions"><button className="subtle-button" disabled={busy} onClick={() => reopenIncident(order)}>Reopen incident for repeat failure</button></div>}
        {(board.role === "authority" || board.role === "platform_admin") && order.status === "repair_submitted" && <div className="workflow-actions authority-actions"><label className="notes-field">Verification / rework notes<textarea value={workflowNotes[order.id] ?? ""} onChange={(e) => setWorkflowNotes((old) => ({ ...old, [order.id]: e.target.value }))} placeholder="Describe why the repair passes or what must be corrected (8+ characters)." rows={3} /></label><button className="primary-button" disabled={busy} onClick={() => actionOrder(order, "verify")}><CheckCircle2 size={14} /> Verify repair</button><button className="subtle-button" disabled={busy} onClick={() => actionOrder(order, "request_rework")}>Request rework</button></div>}
        <div className="workflow-card-foot"><span>{order.rework_count ? `Rework cycles: ${order.rework_count}` : "No rework recorded"}</span><span>Updated {new Date(order.updated_at ?? Date.now()).toLocaleString()}</span></div>
      </article>)}</div>}
    </div>}

    {board?.role === "platform_admin" && <div className="workflow-admin-tools"><div><strong>SLA reminders</strong><span>Scan overdue active work orders. This endpoint creates notifications and audit events, but never changes the work-order status automatically.</span></div><button className="subtle-button" disabled={busy} onClick={runSlaScan}><Bell size={14} /> Run SLA scan</button></div>}

    {board && <div className="workflow-section notifications-section"><div className="workflow-section-title"><Bell size={17} /><div><strong>Notifications</strong><span>Private in-app updates for this account.</span></div><span className="workflow-count">{unreadCount} unread</span></div>
      {(board.notifications ?? []).length === 0 ? <div className="workflow-empty compact">No notifications yet.</div> : <div className="notification-list">{board.notifications.map((item) => <article key={item.id} className={`notification-item ${item.read_at ? "read" : "unread"}`}><div className="notification-icon"><Bell size={15} /></div><div className="notification-copy"><strong>{item.title}</strong><p>{item.message}</p><span>{new Date(item.created_at).toLocaleString()}</span></div>{!item.read_at && <button className="text-button" onClick={() => markRead(item)}>Mark read</button>}</article>)}</div>}
    </div>}
    <div className="workflow-footer"><ShieldCheck size={14} /> Official states require an authorized human decision. AI confidence and repair photos never trigger automatic verification.</div>
  </section>;
}

function MapPinTiny() { return <span className="workflow-map-pin" aria-hidden="true">âŒ–</span>; }
