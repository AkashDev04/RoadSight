import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Bell, Camera, ChevronRight, ClipboardCheck, Inbox, MapPinned, Navigation, ShieldCheck, Wrench } from "lucide-react";
import { call, needsReview, SeverityBadge, StatusBadge, useBoard, when, type WorkOrder } from "../workflow/common";
import { EmptyState, greeting, Kpi } from "./ui";
import type { LiveSession } from "./session";
import type { ViewId } from "./roles";

const NavMap = lazy(() => import("../nav/NavMap"));
type Go = (v: ViewId) => void;
const first = (name: string) => name.split(/\s+/)[0] ?? name;
const dueSort = (a: WorkOrder, b: WorkOrder) => new Date(a.due_at ?? "2999-01-01").getTime() - new Date(b.due_at ?? "2999-01-01").getTime();

function Citizen({ s, go }: { s: LiveSession; go: Go }) {
  const [items, setItems] = useState<Array<{ review_status: string; incident_id: string | null }> | null>(null);
  useEffect(() => { call<{ items: Array<{ review_status: string; incident_id: string | null }> }>("/api/v1/sightings?limit=100&offset=0", s.accessToken).then((d) => setItems(d.items)).catch(() => setItems([])); }, [s.accessToken]);
  return (
    <div className="home">
      <section className="hero-card"><h2>{greeting()}, {first(s.user.displayName)}.</h2>
        <p>Help keep roads safe. Record potholes while you drive, or report one you spotted. Authorities review every report before it becomes an official hazard.</p>
        <div className="row"><button type="button" className="btn btn-primary" onClick={() => go("drive")}><Navigation size={18} aria-hidden="true" /> Start a drive</button>
          <button type="button" className="btn" onClick={() => go("report")}><Camera size={18} aria-hidden="true" /> Report a pothole</button></div></section>
      <div className="kpi-grid">
        <Kpi label="Reports submitted" value={items?.length ?? "…"} hint="Evidence you have saved" onClick={() => go("mine")} />
        <Kpi label="Linked to an incident" value={items ? items.filter((i) => i.incident_id).length : "…"} hint="Matched with a known hazard" />
        <Kpi label="Awaiting review" value={items ? items.filter((i) => i.review_status === "pending").length : "…"} hint="Not yet reviewed by an authority" tone="warn" />
      </div>
      <section><div className="sec-h"><h2>What would you like to do?</h2></div>
        <div className="action-grid">
          <button type="button" className="action" onClick={() => go("drive")}><span className="ic"><Navigation size={22} /></span><div><b>Drive with hazard alerts</b><span>Route, turn guidance and voice warnings. Optionally record potholes with the camera.</span></div></button>
          <button type="button" className="action" onClick={() => go("report")}><span className="ic"><Camera size={22} /></span><div><b>Report with camera or upload</b><span>Live detection with GPS, or upload a photo or video.</span></div></button>
          <button type="button" className="action" onClick={() => go("mine")}><span className="ic"><ClipboardCheck size={22} /></span><div><b>Track my reports</b><span>See which reports were matched, reviewed and fixed.</span></div></button>
          <button type="button" className="action" onClick={() => go("inbox")}><span className="ic"><Bell size={22} /></span><div><b>Notifications</b><span>Updates when your reports change status.</span></div></button>
        </div></section>
      <section><div className="sec-h"><h2>How RoadSight works</h2></div>
        <ol className="steps"><li><b>Detect</b>AI flags possible potholes in your photo or camera feed.</li><li><b>Review</b>A municipal authority checks the evidence and sets severity.</li><li><b>Repair</b>A contractor fixes it and uploads proof.</li><li><b>Verify</b>The authority confirms the repair. Drivers see the result.</li></ol></section>
    </div>
  );
}

function Authority({ token, go }: { token: string; go: Go }) {
  const { board, loading } = useBoard(token);
  const wl = board?.workOrders ?? [], inc = board?.incidents ?? [];
  const review = inc.filter((i) => needsReview(i.status)), toVerify = wl.filter((w) => w.status === "repair_submitted");
  const active = wl.filter((w) => ["assigned", "accepted", "in_progress", "rework_required"].includes(w.status)), overdue = wl.filter((w) => w.is_overdue);
  if (loading) return <div className="rs-skeleton" role="status" aria-label="Loading" />;
  return (
    <div className="home">
      <div className="kpi-grid">
        <Kpi label="Needs review" value={review.length} hint="Incidents waiting for your decision" tone={review.length ? "warn" : "good"} onClick={() => go("queue")} />
        <Kpi label="Repairs to verify" value={toVerify.length} hint="Submitted by contractors" tone={toVerify.length ? "warn" : "good"} onClick={() => go("orders")} />
        <Kpi label="Active repairs" value={active.length} hint="Assigned or in progress" onClick={() => go("orders")} />
        <Kpi label="Overdue" value={overdue.length} hint="Past their due date" tone={overdue.length ? "bad" : "good"} onClick={() => go("orders")} />
      </div>
      <section><div className="sec-h"><h2>Incident map</h2><span className="wf-note">Purple = awaiting review · red / orange / green = official severity</span></div>
        <div className="wf-map wf-map-home"><Suspense fallback={<div className="wf-empty">Loading map…</div>}>
          <NavMap position={null} follow={false} headingUp={false} route={null} destination={null} onUserMove={() => undefined} onTap={() => undefined} onSelect={() => go("queue")}
            hazards={inc.filter((i) => i.status !== "rejected" && i.status !== "resolved").map((i) => ({ id: i.id, lng: i.longitude, lat: i.latitude, severity: i.severity === "unassessed" ? null : i.severity, kind: needsReview(i.status) ? "candidate" as const : "reviewed" as const }))} /></Suspense></div></section>
      <div className="wf-split" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(340px,1fr))" }}>
        <section><div className="sec-h"><h2>Awaiting your decision</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => go("queue")}>Open queue</button></div>
          {review.length === 0 ? <EmptyState icon={Inbox} title="Nothing waiting" text="New reports from citizens will appear here for review." /> :
            <div className="list-card">{review.slice(0, 5).map((i) => <button key={i.id} type="button" className="list-row" onClick={() => go("queue")}><div className="grow"><b>{i.title}</b><small>{i.incident_code} · {i.sighting_count} sighting{i.sighting_count === 1 ? "" : "s"}</small></div><StatusBadge value={i.status} /><ChevronRight size={16} aria-hidden="true" /></button>)}</div>}</section>
        <section><div className="sec-h"><h2>Repairs to verify</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => go("orders")}>Open work orders</button></div>
          {toVerify.length === 0 ? <EmptyState icon={ClipboardCheck} title="No repairs awaiting verification" text="Submitted repairs appear here with their photos." /> :
            <div className="list-card">{toVerify.slice(0, 5).map((w) => <button key={w.id} type="button" className="list-row" onClick={() => go("orders")}><div className="grow"><b>{w.incident_title}</b><small>{w.work_order_code} · {w.contractor_organization_name}</small></div><SeverityBadge value={w.incident_severity} /><ChevronRight size={16} aria-hidden="true" /></button>)}</div>}</section>
      </div>
    </div>
  );
}

function Contractor({ token, go }: { token: string; go: Go }) {
  const { board, loading } = useBoard(token);
  const wl = board?.workOrders ?? [];
  const todo = wl.filter((w) => ["assigned", "accepted", "rework_required"].includes(w.status)), prog = wl.filter((w) => w.status === "in_progress");
  const sub = wl.filter((w) => w.status === "repair_submitted"), overdue = wl.filter((w) => w.is_overdue), rework = wl.filter((w) => w.status === "rework_required");
  const next = useMemo(() => wl.filter((w) => ["assigned", "accepted", "in_progress", "rework_required"].includes(w.status)).sort(dueSort).slice(0, 5), [wl]);
  if (loading) return <div className="rs-skeleton" role="status" aria-label="Loading" />;
  return (
    <div className="home">
      {rework.length > 0 && <p className="wf-err" role="alert" style={{ margin: 0, padding: "12px 16px", borderRadius: 14 }}><b>{rework.length} job{rework.length > 1 ? "s need" : " needs"} rework.</b> Read the authority's notes before starting again.</p>}
      <div className="kpi-grid">
        <Kpi label="To do" value={todo.length} hint="Accept or start" tone={todo.length ? "warn" : "good"} onClick={() => go("jobs")} />
        <Kpi label="In progress" value={prog.length} hint="Upload photos and submit" onClick={() => go("jobs")} />
        <Kpi label="Awaiting verification" value={sub.length} hint="With the municipality" onClick={() => go("jobs")} />
        <Kpi label="Overdue" value={overdue.length} hint="Past their due date" tone={overdue.length ? "bad" : "good"} onClick={() => go("jobs")} />
      </div>
      <section><div className="sec-h"><h2>Next up</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => go("jobs")}>All jobs</button></div>
        {next.length === 0 ? <EmptyState icon={Wrench} title="No active jobs" text="Work assigned by your municipality appears here." /> :
          <div className="list-card">{next.map((w) => <button key={w.id} type="button" className="list-row" onClick={() => go("jobs")}><div className="grow"><b>{w.incident_title}</b><small>{w.work_order_code} · due {when(w.due_at)}{w.is_overdue ? " · overdue" : ""}</small></div><SeverityBadge value={w.incident_severity} /><StatusBadge value={w.status} /></button>)}</div>}</section>
      <p className="wf-info" style={{ margin: 0, padding: "10px 14px", borderRadius: 12 }}>Verification is done by the municipality. You cannot verify your own repair or change the official severity.</p>
    </div>
  );
}

function Admin({ token, go }: { token: string; go: Go }) {
  const [sys, setSys] = useState<{ counts: Record<string, number>; ml: { status: string } } | null>(null);
  const [ready, setReady] = useState<{ services: Record<string, { status: string }> } | null>(null);
  useEffect(() => {
    call<{ counts: Record<string, number>; ml: { status: string } }>("/api/v1/admin/system", token).then(setSys).catch(() => undefined);
    fetch("/api/v1/health/ready", { cache: "no-store" }).then((r) => r.json()).then(setReady).catch(() => undefined);
  }, [token]);
  const c = sys?.counts;
  return (
    <div className="home">
      <div className="kpi-grid">
        <Kpi label="Active users" value={c?.users_active ?? "…"} hint={c ? `${c.users_inactive} deactivated` : undefined} onClick={() => go("ops")} />
        <Kpi label="Incidents" value={c?.incidents_total ?? "…"} onClick={() => go("queue")} />
        <Kpi label="Sightings, 24 h" value={c?.sightings_24h ?? "…"} hint={c ? `${c.sightings_without_location} without location` : undefined} />
        <Kpi label="Overdue repairs" value={c?.overdue_work_orders ?? "…"} tone={c && c.overdue_work_orders > 0 ? "bad" : "good"} />
      </div>
      <section><div className="sec-h"><h2>Service health</h2><button type="button" className="btn btn-ghost btn-sm" onClick={() => go("ops")}>Open operations</button></div>
        <div className="kpi-grid">{ready ? Object.entries(ready.services).map(([n, v]) => <Kpi key={n} label={n.replace(/_/g, " ")} value={v.status === "ok" ? "Healthy" : "Problem"} tone={v.status === "ok" ? "good" : "bad"} />) : <div className="rs-skeleton" />}</div></section>
      <div className="action-grid">
        <button type="button" className="action" onClick={() => go("ops")}><span className="ic"><ShieldCheck size={22} /></span><div><b>Manage people and organizations</b><span>Create accounts, change roles, deactivate access.</span></div></button>
        <button type="button" className="action" onClick={() => go("queue")}><span className="ic"><MapPinned size={22} /></span><div><b>Oversee incidents</b><span>Review the global incident queue.</span></div></button>
      </div>
    </div>
  );
}

export default function HomeView({ session, onNavigate }: { session: LiveSession; onNavigate: Go }) {
  const t = session.accessToken, r = session.user.role;
  return r === "citizen" ? <Citizen s={session} go={onNavigate} /> : r === "authority" ? <Authority token={t} go={onNavigate} /> : r === "contractor" ? <Contractor token={t} go={onNavigate} /> : <Admin token={t} go={onNavigate} />;
}
