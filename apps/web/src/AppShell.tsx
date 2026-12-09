import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis, Monitor, Moon, Sun } from "lucide-react";
import type { RoadSightSession } from "./components/AuthPanel";
import AuthScreen, { Mark } from "./shell/AuthScreen";
import ErrorBoundary from "./shell/ErrorBoundary";
import AccountView from "./shell/AccountView";
import HomeView from "./shell/HomeView";
import { initials } from "./shell/ui";
import { useTheme } from "./shell/useTheme";
import { useSessionKeeper, type LiveSession } from "./shell/session";
import { navFor, resolveView, ROLE_LABEL, type Role, type ViewId } from "./shell/roles";

const ReportView = lazy(() => import("./shell/ReportView"));
const MyReports = lazy(() => import("./citizen/MyReports"));
const NavigationScreen = lazy(() => import("./nav/NavigationScreen"));
const WorkOrderBoard = lazy(() => import("./workflow/WorkOrderBoard"));
const InboxView = lazy(() => import("./shell/InboxView"));
const IncidentQueue = lazy(() => import("./authority/IncidentQueue"));
const RecurrenceReview = lazy(() => import("./authority/RecurrenceReview"));
const AdminConsole = lazy(() => import("./admin/AdminConsole"));

function renderView(view: ViewId, role: Role, token: string, session: LiveSession, go: (v: ViewId) => void): ReactNode {
  switch (view) {
    case "home": return <HomeView session={session} onNavigate={go} />;
    case "report": return <ReportView accessToken={token} />;
    case "mine": return <MyReports accessToken={token} onNavigate={go} />;
    case "drive": return <NavigationScreen accessToken={token} />;
    case "jobs": return <WorkOrderBoard accessToken={token} mode="contractor" />;
    case "orders": return <WorkOrderBoard accessToken={token} mode="authority" />;
    case "inbox": return <InboxView accessToken={token} />;
    case "queue": return <IncidentQueue accessToken={token} />;
    case "recurrence": return role === "authority" || role === "platform_admin" ? <RecurrenceReview accessToken={token} /> : null;
    case "ops": return <AdminConsole accessToken={token} />;
    default: return null;
  }
}

export default function AppShell() {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [expired, setExpired] = useState(false);
  const [offline, setOffline] = useState(false);
  const [more, setMore] = useState(false);
  const [unread, setUnread] = useState(0);
  const [hash, setHash] = useState(() => window.location.hash);
  const { theme, cycle } = useTheme();
  const tokenRef = useRef(""); tokenRef.current = session?.accessToken ?? "";
  const onSession = useCallback((s: RoadSightSession | null) => { setExpired(false); setOffline(false); setSession(s ? { ...s, issuedAt: Date.now() } : null); }, []);
  const onExpired = useCallback(() => { setExpired(true); setSession(null); }, []);
  useSessionKeeper(session, setSession, onExpired, setOffline);
  useEffect(() => { const f = () => { setHash(window.location.hash); setMore(false); }; window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);

  const signedIn = session !== null;
  useEffect(() => { // unread notification badge
    if (!signedIn) return;
    let off = false;
    const load = () => fetch("/api/v1/notifications?limit=1", { headers: { Authorization: `Bearer ${tokenRef.current}` }, cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (!off && d && typeof d.unreadCount === "number") setUnread(d.unreadCount); }).catch(() => undefined);
    void load(); const t = window.setInterval(load, 60_000);
    return () => { off = true; window.clearInterval(t); };
  }, [signedIn, hash]);

  if (!session) return <AuthScreen onSession={onSession} expired={expired} />;

  const role = session.user.role as Role;
  const items = navFor(role);
  const view = resolveView(role, hash);
  const current = items.find((i) => i.id === view)!;
  const go = (id: ViewId) => { setMore(false); window.location.hash = `/${id}`; window.scrollTo({ top: 0 }); };
  const ThemeIcon = theme === "dark" ? Moon : theme === "light" ? Sun : Monitor;
  const themeLabel = theme === "system" ? "Theme: automatic" : theme === "dark" ? "Theme: dark" : "Theme: light";
  const tabs = items.length > 5 ? items.slice(0, 4) : items, overflow = items.length > 5 ? items.slice(4) : [];
  const moreActive = overflow.some((i) => i.id === view);
  const badge = (id: ViewId) => (id === "inbox" && unread > 0 ? <span className="rs-badge-dot" aria-label={`${unread} unread`}>{unread > 9 ? "9+" : unread}</span> : null);
  const hasHeader = view !== "home" && current.blurb !== "";

  return (
    <div className="rs-app">
      <a className="rs-skip" href="#rs-content">Skip to content</a>
      {offline && <div className="rs-banner" role="status" style={{ gridColumn: "1 / -1" }}>Connection problem. Retrying to keep your session active; recent actions may not have saved.</div>}
      <aside className="rs-rail" aria-label="Primary">
        <div className="rs-brand"><Mark /> RoadSight</div>
        <span className="rs-role-chip"><i />{ROLE_LABEL[role]}</span>
        <nav className="rs-nav" aria-label="Workspace navigation">
          {items.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={id === view ? "page" : undefined} onClick={() => go(id)}><Icon size={19} aria-hidden="true" />{label}{badge(id)}</button>)}
        </nav>
        <div className="rs-rail-foot">
          <button type="button" className="rs-theme" onClick={cycle} aria-label={`${themeLabel}. Click to change.`}><ThemeIcon size={18} aria-hidden="true" />{themeLabel.replace("Theme: ", "Theme · ")}</button>
          <div className="rs-user"><span className="rs-avatar" aria-hidden="true">{initials(session.user.displayName)}</span><div><b>{session.user.displayName}</b><small>{session.user.organizationName ?? session.user.email}</small></div></div>
        </div>
      </aside>
      <div className="rs-topbar"><div className="rs-brand"><Mark size={24} /> RoadSight</div><span className="rs-role-chip"><i />{ROLE_LABEL[role]}</span></div>
      <main id="rs-content" className="rs-main" data-view={view} tabIndex={-1}>
        {view === "home" ? <header className="rs-head"><div><h1>Overview</h1></div></header> : hasHeader && <header className="rs-head"><div><h1>{current.title}</h1><p>{current.blurb}</p></div></header>}
        <ErrorBoundary resetKey={view}>
          <Suspense fallback={<div className="rs-skeleton" role="status" aria-label="Loading" />}>
            <div className="rs-view" key={view}>{view === "account" ? <AccountView session={session} onSignedOut={() => onSession(null)} /> : renderView(view, role, session.accessToken, session, go)}</div>
          </Suspense>
        </ErrorBoundary>
      </main>
      <nav className="rs-tabbar" aria-label="Workspace navigation">
        {tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-current={id === view ? "page" : undefined} onClick={() => go(id)}><Icon size={22} aria-hidden="true" />{label}{badge(id)}</button>)}
        {overflow.length > 0 && <button type="button" aria-current={moreActive ? "page" : undefined} aria-expanded={more} onClick={() => setMore(!more)}><Ellipsis size={22} aria-hidden="true" />More{unread > 0 && overflow.some((i) => i.id === "inbox") && <span className="rs-badge-dot">{unread > 9 ? "9+" : unread}</span>}</button>}
      </nav>
      {more && <><div className="rs-scrim" onClick={() => setMore(false)} /><div className="rs-sheet" role="dialog" aria-label="More">
        <i aria-hidden="true" />
        {overflow.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => go(id)}><Icon size={20} aria-hidden="true" />{label}{badge(id)}</button>)}
        <button type="button" onClick={cycle}><ThemeIcon size={20} aria-hidden="true" />{themeLabel}</button>
      </div></>}
    </div>
  );
}
