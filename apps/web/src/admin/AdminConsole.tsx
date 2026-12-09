import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { call, post, when } from "../workflow/common";

type Tab = "overview" | "people" | "orgs" | "audit";
type Org = { id: string; name: string; organization_type: "municipality" | "contractor"; is_active: boolean; created_at: string };
type Person = { id: string; email: string; display_name: string; role: string; organization_id: string | null; organization_name: string | null; is_active: boolean; last_login_at: string | null };
type Audit = { id: string; entity_type: string; action: string; details: unknown; occurred_at: string; actor_display_name: string | null; actor_role: string | null };
type Ready = { status: string; services: Record<string, { status: string; message?: string; postgis?: string }> };
type Sys = { counts: Record<string, number>; usersByRole: Array<{ role: string; n: number }>; incidentsByStatus: Array<{ status: string; n: number }>; workOrdersByStatus: Array<{ status: string; n: number }>; ml: { status: string; message?: string; info?: Record<string, unknown> }; generatedAt: string; note: string };
const ROLE_LABEL: Record<string, string> = { citizen: "Citizen", authority: "Authority", contractor: "Contractor", platform_admin: "Platform admin" };
const pretty = (s: string) => s.replace(/_/g, " ");

function Overview({ token }: { token: string }) {
  const [ready, setReady] = useState<Ready | null>(null); const [sys, setSys] = useState<Sys | null>(null); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const load = useCallback(async () => {
    setErr("");
    const [r, s] = await Promise.allSettled([fetch("/api/v1/health/ready", { cache: "no-store" }).then((x) => x.json() as Promise<Ready>), call<Sys>("/api/v1/admin/system", token)]);
    if (r.status === "fulfilled") setReady(r.value); else setErr("Could not read service health.");
    if (s.status === "fulfilled") setSys(s.value); else setErr(s.reason instanceof Error ? s.reason.message : "Could not load system data.");
  }, [token]);
  useEffect(() => { void load(); }, [load]);
  const info = sys?.ml.info as { checkpoint_name?: string; checkpoint_sha256?: string; device?: string; loaded?: boolean; input_color_order?: string; runtime?: Record<string, unknown> | null } | undefined;
  const c = sys?.counts;
  return (
    <div className="wf">
      {err && <p className="wf-err" role="alert">{err}</p>}{msg && <p className="wf-ok" role="status">{msg}</p>}
      <div className="wf-bar"><button type="button" className="wf-btn" onClick={() => void load()}>Refresh</button>
        <button type="button" className="wf-btn" onClick={() => void post<{ message?: string }>("/api/v1/platform/sla-scan", token, { limit: 100 }).then((d) => setMsg(d.message ?? "SLA scan complete.")).catch((e) => setErr(e.message))}>Run overdue-work scan</button>
        {sys && <span className="wf-note">Updated {when(sys.generatedAt)}</span>}</div>
      <div className="wf-tiles" aria-label="Service health">
        {ready ? Object.entries(ready.services).map(([name, v]) => (
          <div key={name} className={`wf-tile ${v.status === "ok" ? "good" : "bad"}`}><b>{pretty(name)}</b><span>{v.status === "ok" ? "Healthy" : "Problem"}</span>{v.message && <small>{v.message}</small>}{v.postgis && <small>PostGIS {v.postgis.split(" ")[0]}</small>}</div>
        )) : <div className="rs-skeleton" />}
      </div>
      {sys && <>
        <div className="wf-card"><h3>Detection model</h3>
          {sys.ml.status !== "ok" ? <p className="wf-err">{sys.ml.message}</p> : (
            <dl className="wf-kv"><dt>Loaded</dt><dd>{info?.loaded ? "Yes" : "No"}</dd><dt>Checkpoint</dt><dd>{info?.checkpoint_name ?? "–"}</dd>
              <dt>SHA-256</dt><dd style={{ fontFamily: "var(--rs-mono)", fontSize: ".78rem" }}>{info?.checkpoint_sha256 ?? "–"}</dd>
              <dt>Device</dt><dd>{info?.device ?? "–"}</dd>
              <dt>Runtime</dt><dd>{info?.runtime ? Object.entries(info.runtime).filter(([k]) => ["torch", "ultralytics_version", "yolov12_commit", "cuda_available"].includes(k)).map(([k, v]) => `${pretty(k)}: ${String(v).slice(0, 12)}`).join(" · ") : "–"}</dd>
              <dt>Input colour order</dt><dd>{info?.input_color_order ?? "–"}</dd></dl>)}
          <p className="wf-note">Accuracy figures are not shown: no held-out evaluation has been recorded in the platform.</p></div>
        <div className="wf-tiles">
          {[["Active users", c?.users_active], ["Deactivated users", c?.users_inactive], ["Organizations", c?.organizations_active], ["Incidents", c?.incidents_total], ["Sightings (24 h)", c?.sightings_24h], ["Sightings without location", c?.sightings_without_location], ["Overdue work orders", c?.overdue_work_orders]].map(([l, v]) => <div key={String(l)} className="wf-tile"><b>{String(v ?? 0)}</b><span>{String(l)}</span></div>)}
        </div>
        <div className="wf-split" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
          {([["Users by role", sys.usersByRole.map((x) => [ROLE_LABEL[x.role] ?? x.role, x.n])], ["Incidents by status", sys.incidentsByStatus.map((x) => [pretty(x.status), x.n])], ["Work orders by status", sys.workOrdersByStatus.map((x) => [pretty(x.status), x.n])]] as Array<[string, Array<[string, number]>]>).map(([title, rows]) => (
            <div key={title} className="wf-card"><h3>{title}</h3>{rows.length === 0 ? <p className="wf-note">None yet.</p> : <dl className="wf-kv">{rows.map(([k, n]) => <Fragment key={k}><dt style={{ textTransform: "capitalize" }}>{k}</dt><dd>{n}</dd></Fragment>)}</dl>}</div>))}
        </div>
        <p className="wf-info">{sys.note}</p></>}
    </div>
  );
}

function People({ token }: { token: string }) {
  const [orgs, setOrgs] = useState<Org[]>([]); const [users, setUsers] = useState<Person[]>([]); const [total, setTotal] = useState(0); const [page, setPage] = useState(1);
  const [q, setQ] = useState(""); const [role, setRole] = useState(""); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const [edit, setEdit] = useState<Person | null>(null); const [eRole, setERole] = useState(""); const [eOrg, setEOrg] = useState(""); const [eActive, setEActive] = useState(true);
  const [creating, setCreating] = useState(false); const [nu, setNu] = useState({ displayName: "", email: "", password: "", role: "citizen", organizationId: "" });
  const load = useCallback(async () => {
    try {
      const d = await call<{ users: Person[]; total: number }>(`/api/v1/admin/people?page=${page}&limit=20&q=${encodeURIComponent(q)}&role=${role}`, token); setUsers(d.users); setTotal(d.total); setErr("");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load people."); }
  }, [token, page, q, role]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { call<{ organizations: Org[] }>("/api/v1/admin/organizations", token).then((d) => setOrgs(d.organizations)).catch(() => undefined); }, [token]);
  const orgFor = (r: string) => orgs.filter((o) => o.is_active && ((r === "authority" && o.organization_type === "municipality") || (r === "contractor" && o.organization_type === "contractor")));
  const open = (u: Person) => { setEdit(u); setERole(u.role); setEOrg(u.organization_id ?? ""); setEActive(u.is_active); setMsg(""); };
  const save = async () => {
    if (!edit) return; setErr("");
    try {
      const d = await call<{ message: string }>(`/api/v1/admin/users/${edit.id}`, token, { method: "PATCH", body: JSON.stringify({ role: eRole, organizationId: eOrg || null, isActive: eActive }) });
      setMsg(d.message); setEdit(null); await load();
    } catch (e) { setErr(e instanceof Error ? e.message : "Update failed."); }
  };
  const create = async (e: FormEvent) => {
    e.preventDefault(); setErr("");
    try { await post("/api/v1/admin/users", token, { ...nu, organizationId: nu.organizationId || undefined }); setMsg("Account created."); setCreating(false); setNu({ displayName: "", email: "", password: "", role: "citizen", organizationId: "" }); await load(); }
    catch (x) { setErr(x instanceof Error ? x.message : "Could not create the account."); }
  };
  return (
    <div className="wf">
      {err && <p className="wf-err" role="alert">{err}</p>}{msg && <p className="wf-ok" role="status">{msg}</p>}
      <div className="wf-bar">
        <input className="wf-search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name or email" aria-label="Search people" />
        <select className="wf-chip" value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }} aria-label="Filter by role"><option value="">All roles</option>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button type="button" className="wf-btn primary" onClick={() => setCreating(!creating)}>{creating ? "Close" : "New account"}</button>
      </div>
      {creating && (
        <form className="wf-card wf-form" onSubmit={create} aria-label="Create account">
          <label>Name<input value={nu.displayName} onChange={(e) => setNu({ ...nu, displayName: e.target.value })} required minLength={2} /></label>
          <label>Email<input type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} required /></label>
          <label>Temporary password<input type="password" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} required autoComplete="new-password" /></label>
          <label>Role<select value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value, organizationId: "" })}><option value="citizen">Citizen</option><option value="authority">Authority</option><option value="contractor">Contractor</option></select></label>
          {nu.role !== "citizen" && <label>Organization<select value={nu.organizationId} onChange={(e) => setNu({ ...nu, organizationId: e.target.value })} required><option value="">Choose…</option>{orgFor(nu.role).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
          <div className="wf-actions"><button className="wf-btn primary" type="submit">Create account</button></div>
        </form>)}
      <div className="wf-tablewrap"><table className="wf-table"><thead><tr><th>Name</th><th>Role</th><th>Organization</th><th>Status</th><th>Last sign-in</th><th /></tr></thead><tbody>
        {users.map((u) => (<tr key={u.id}><td><b>{u.display_name}</b><br /><small>{u.email}</small></td><td>{ROLE_LABEL[u.role] ?? u.role}</td><td>{u.organization_name ?? "–"}</td>
          <td><span className={u.is_active ? "wf-sev wf-sev-minor" : "wf-sev wf-sev-severe"}>{u.is_active ? "Active" : "Deactivated"}</span></td><td>{when(u.last_login_at)}</td>
          <td>{u.role !== "platform_admin" && <button type="button" className="wf-btn" onClick={() => open(u)}>Edit</button>}</td></tr>))}
        {users.length === 0 && <tr><td colSpan={6} className="wf-note">No people match.</td></tr>}</tbody></table></div>
      <div className="wf-bar"><button type="button" className="wf-chip" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span className="wf-note">Page {page} of {Math.max(1, Math.ceil(total / 20))} · {total} people</span>
        <button type="button" className="wf-chip" disabled={page * 20 >= total} onClick={() => setPage(page + 1)}>Next</button></div>
      {edit && (
        <div className="wf-card wf-form" role="dialog" aria-label={`Edit ${edit.display_name}`}><h3>Edit {edit.display_name}</h3>
          <label>Role<select value={eRole} onChange={(e) => { setERole(e.target.value); setEOrg(""); }}><option value="citizen">Citizen</option><option value="authority">Authority</option><option value="contractor">Contractor</option></select></label>
          {eRole !== "citizen" && <label>Organization<select value={eOrg} onChange={(e) => setEOrg(e.target.value)}><option value="">Choose…</option>{orgFor(eRole).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={eActive} onChange={(e) => setEActive(e.target.checked)} /> Account active</label>
          <p className="wf-note">Saving signs the person out of existing sessions. Deactivated accounts are blocked immediately.</p>
          <div className="wf-actions"><button type="button" className="wf-btn primary" onClick={() => void save()}>Save changes</button><button type="button" className="wf-btn" onClick={() => setEdit(null)}>Cancel</button></div></div>)}
    </div>
  );
}

function Orgs({ token }: { token: string }) {
  const [orgs, setOrgs] = useState<Org[]>([]); const [name, setName] = useState(""); const [type, setType] = useState("municipality"); const [err, setErr] = useState(""); const [msg, setMsg] = useState("");
  const load = useCallback(() => call<{ organizations: Org[] }>("/api/v1/admin/organizations", token).then((d) => setOrgs(d.organizations)).catch((e) => setErr(e.message)), [token]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="wf">
      {err && <p className="wf-err" role="alert">{err}</p>}{msg && <p className="wf-ok" role="status">{msg}</p>}
      <form className="wf-card wf-form" aria-label="Create organization" onSubmit={(e) => { e.preventDefault(); setErr(""); void post("/api/v1/admin/organizations", token, { name, organizationType: type }).then(() => { setMsg("Organization created."); setName(""); return load(); }).catch((x) => setErr(x.message)); }}>
        <h3>New organization</h3><label>Name<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={160} /></label>
        <label>Type<select value={type} onChange={(e) => setType(e.target.value)}><option value="municipality">Municipality (authority)</option><option value="contractor">Contractor</option></select></label>
        <div className="wf-actions"><button className="wf-btn primary" type="submit">Create</button></div></form>
      <div className="wf-tablewrap"><table className="wf-table"><thead><tr><th>Name</th><th>Type</th><th>Status</th><th>Created</th></tr></thead><tbody>
        {orgs.map((o) => <tr key={o.id}><td><b>{o.name}</b></td><td style={{ textTransform: "capitalize" }}>{o.organization_type}</td><td>{o.is_active ? "Active" : "Inactive"}</td><td>{when(o.created_at)}</td></tr>)}
        {orgs.length === 0 && <tr><td colSpan={4} className="wf-note">No organizations yet.</td></tr>}</tbody></table></div>
    </div>
  );
}

function AuditLog({ token }: { token: string }) {
  const [items, setItems] = useState<Audit[]>([]); const [next, setNext] = useState<string | null>(null); const [entity, setEntity] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const load = useCallback(async (before?: string | null) => {
    setBusy(true);
    try { const d = await call<{ items: Audit[]; nextBefore: string | null }>(`/api/v1/admin/audit?limit=50${entity ? `&entityType=${entity}` : ""}${before ? `&before=${before}` : ""}`, token); setItems((p) => (before ? [...p, ...d.items] : d.items)); setNext(d.nextBefore); setErr(""); }
    catch (e) { setErr(e instanceof Error ? e.message : "Could not load the audit log."); } finally { setBusy(false); }
  }, [token, entity]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="wf">
      {err && <p className="wf-err" role="alert">{err}</p>}
      <div className="wf-bar"><select className="wf-chip" value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Filter by record type"><option value="">All records</option>{["user", "incident", "work_order", "sighting", "organization"].map((x) => <option key={x} value={x}>{pretty(x)}</option>)}</select></div>
      <div className="wf-tablewrap"><table className="wf-table"><thead><tr><th>When</th><th>Action</th><th>Record</th><th>By</th><th>Details</th></tr></thead><tbody>
        {items.map((a) => <tr key={a.id}><td>{when(a.occurred_at)}</td><td>{pretty(a.action.replace(/\./g, " "))}</td><td>{pretty(a.entity_type)}</td><td>{a.actor_display_name ?? "system"}{a.actor_role ? ` (${ROLE_LABEL[a.actor_role] ?? a.actor_role})` : ""}</td>
          <td><details><summary>View</summary><pre className="wf-pre">{JSON.stringify(a.details, null, 2).slice(0, 1200)}</pre></details></td></tr>)}
        {items.length === 0 && !busy && <tr><td colSpan={5} className="wf-note">No audit events.</td></tr>}</tbody></table></div>
      {next && <div className="wf-actions"><button type="button" className="wf-btn" disabled={busy} onClick={() => void load(next)}>Load older</button></div>}
    </div>
  );
}

export default function AdminConsole({ accessToken }: { accessToken: string }) {
  const [tab, setTab] = useState<Tab>("overview");
  const tabs: Array<[Tab, string]> = [["overview", "Overview"], ["people", "People"], ["orgs", "Organizations"], ["audit", "Audit log"]];
  return (
    <div className="wf">
      <div className="rs-seg" role="tablist" aria-label="Admin sections">{tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
      {tab === "overview" && <Overview token={accessToken} />}{tab === "people" && <People token={accessToken} />}{tab === "orgs" && <Orgs token={accessToken} />}{tab === "audit" && <AuditLog token={accessToken} />}
    </div>
  );
}
