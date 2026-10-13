import { useCallback, useEffect, useMemo, useState } from "react";
import AuthPanel, { type RoadSightSession } from "./components/AuthPanel";
import DetectionPanel from "./components/DetectionPanel";
import SightingHistoryPanel from "./components/SightingHistoryPanel";
import IncidentBoardPanel from "./components/IncidentBoardPanel";
import WorkflowsPanel from "./components/WorkflowsPanel";
import DriverMapPanel from "./components/DriverMapPanel";
import RecurrenceReviewPanel from "./components/RecurrenceReviewPanel";
import AdminOperationsPanel from "./components/AdminOperationsPanel";
import {
  Activity, ArrowDownRight, ArrowUpRight, BellRing, CheckCircle2, ChevronRight, CircleAlert,
  Clock3, Cpu, Database, FileSearch, Gauge, Globe2, LocateFixed, MapPinned, Radar, RefreshCw,
  Server, ShieldCheck, TriangleAlert, Wifi, Workflow, type LucideIcon,
} from "lucide-react";

type UserRole = "citizen" | "authority" | "contractor" | "platform_admin";
type ServiceState = "checking" | "ok" | "error" | "unknown";
type ServiceHealth = { status?: string; service?: string; mode?: string; model_loaded?: boolean; database?: string; postgis?: string; message?: string };
type Readiness = { status?: string; timestamp?: string; note?: string; services?: Record<string, ServiceHealth> };
type LocationSample = { latitude: number; longitude: number; accuracy: number; capturedAt: string };

const serviceMeta: Array<{ key: string; label: string; detail: string; icon: LucideIcon }> = [
  { key: "api", label: "API gateway", detail: "Express · auth · protected uploads", icon: Server },
  { key: "database", label: "Spatial database", detail: "PostgreSQL · PostGIS", icon: Database },
  { key: "redis", label: "Job queue foundation", detail: "Redis · retries and reminders later", icon: Workflow },
  { key: "ml_service", label: "AI inference service", detail: "Python · FastAPI · YOLO", icon: Cpu },
];
const roadmap = [
  { number: "02", title: "Identity & permissions", text: "Secure sessions, four roles, organization scoping and guarded endpoints.", status: "COMPLETE" },
  { number: "03", title: "Real detection pipeline", text: "YOLO checkpoint loading, authenticated image/video inference, upload limits and held-out evaluation.", status: "COMPLETE" },
  { number: "04", title: "Location & evidence ingestion", text: "Explicit GPS provenance, supported media metadata and persisted sightings awaiting review.", status: "COMPLETE" },
  { number: "05", title: "Duplicate matching", text: "Conservatively link nearby repeated evidence to canonical incident candidates; ambiguous matches stay unlinked for review.", status: "COMPLETE" },
  { number: "06", title: "Authority & contractor workflows", text: "Review incidents, assign contractors, collect repair evidence, verify completion, and record auditable SLA reminders.", status: "COMPLETE" },
  { number: "07", title: "Driver map & alerts", text: "Show reviewed hazards near a driver or planned route, with clear severity labels and repeat-alert suppression.", status: "COMPLETE" },
  { number: "08", title: "Final integration & operations", text: "Live-camera inference, evidence-aligned overlays, role-specific workspaces, recurring-hazard review, and operational provisioning.", status: "CURRENT" },
];
function StateDot({ state }: { state: ServiceState }) { return <span className={`state-dot ${state}`} aria-hidden="true" />; }
function statusFor(value?: ServiceHealth): ServiceState {
  if (!value) return "checking";
  return value.status === "ok" ? "ok" : value.status === "error" ? "error" : "unknown";
}
function formatAge(timestamp?: string) {
  if (!timestamp) return "Not checked yet";
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "Just checked" : `Checked ${date.toLocaleTimeString()}`;
}

export default function App() {
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<UserRole | null>(null);
  const handleSessionChange = useCallback((session: RoadSightSession | null) => {
    setAccessToken(session?.accessToken ?? null);
    setUserRole(session?.user.role ?? null);
  }, []);
  const [healthState, setHealthState] = useState<ServiceState>("checking");
  const [apiState, setApiState] = useState<ServiceState>("checking");
  const [lastCheck, setLastCheck] = useState<string>();
  const [checking, setChecking] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [location, setLocation] = useState<LocationSample | null>(null);
  const [locationMessage, setLocationMessage] = useState("Location is off. Nothing is collected until you choose to test device location.");
  const [locationError, setLocationError] = useState(false);

  const pollHealth = useCallback(async (manual = false) => {
    if (manual) setChecking(true);
    try {
      const [liveResponse, readyResponse] = await Promise.all([
        fetch("/api/v1/health/live", { cache: "no-store" }),
        fetch("/api/v1/health/ready", { cache: "no-store" }),
      ]);
      const data = await readyResponse.json() as Readiness;
      setReadiness(data);
      setApiState(liveResponse.ok ? "ok" : "error");
      setHealthState(readyResponse.ok && data.status === "healthy" ? "ok" : "error");
      setLastCheck(new Date().toISOString());
    } catch {
      setApiState("error");
      setHealthState("error");
      setReadiness({ status: "unreachable", note: "Could not reach the API. Wait for Docker health checks or inspect the api container logs.", services: {} });
      setLastCheck(new Date().toISOString());
    } finally {
      if (manual) setChecking(false);
    }
  }, []);

  useEffect(() => {
    void pollHealth();
    const timer = window.setInterval(() => void pollHealth(), 10000);
    return () => window.clearInterval(timer);
  }, [pollHealth]);

  const serviceItems = useMemo(() => {
    const apiHealth: ServiceHealth = { status: apiState === "ok" ? "ok" : apiState === "error" ? "error" : "unknown" };
    return serviceMeta.map((item) => ({
      ...item, health: item.key === "api" ? apiHealth : readiness?.services?.[item.key],
      state: item.key === "api" ? apiState : statusFor(readiness?.services?.[item.key]),
    }));
  }, [apiState, readiness]);

  const testLocation = () => {
    setLocationError(false);
    setLocation(null);
    if (!("geolocation" in navigator)) {
      setLocationError(true);
      setLocationMessage("This browser does not expose device geolocation. Choose manual coordinates or save with an unknown location in the sighting form.");
      return;
    }
    setLocationBusy(true);
    setLocationMessage("Waiting for browser/device permission and a location fix…");
    navigator.geolocation.getCurrentPosition((position) => {
      setLocation({
        latitude: position.coords.latitude, longitude: position.coords.longitude,
        accuracy: position.coords.accuracy, capturedAt: new Date(position.timestamp).toISOString(),
      });
      setLocationBusy(false);
      setLocationMessage("This diagnostic sample stays in the browser. It is not sent unless you separately request location in the sighting form and save a sighting.");
    }, (error) => {
      setLocationBusy(false);
      setLocationError(true);
      const messages: Record<number, string> = {
        1: "Permission denied. Allow location access for localhost in browser settings, then retry.",
        2: "A location fix is unavailable. Check Windows Location Services or use a GPS-capable phone in a later mobile test.",
        3: "Location request timed out. Try again or choose manual coordinates in the sighting form.",
      };
      setLocationMessage(messages[error.code] ?? "Could not read device location. Use manual coordinates or save with an unknown location in the sighting form.");
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark"><Radar size={23} strokeWidth={2.4} /></div>
          <div><div className="brand-name">RoadSight<span>.</span></div><div className="brand-sub">ROAD INTELLIGENCE</div></div>
        </div>
        <div className="workspace-label">WORKSPACE</div>
        <nav className="nav-list" aria-label="Main navigation">
          <a className="nav-link active" href="#overview"><Gauge size={17} /> Overview <span className="nav-indicator" /></a>
          {(!userRole || userRole === "citizen" || userRole === "platform_admin") && <a className="nav-link" href="#detection"><Cpu size={17} /> Detection &amp; camera</a>}
          {userRole === "citizen" && <a className="nav-link" href="#sightings"><FileSearch size={17} /> My reports</a>}
          {(userRole === "authority" || userRole === "platform_admin") && <a className="nav-link" href="#incidents"><MapPinned size={17} /> Incident review</a>}
          {accessToken && <a className="nav-link" href="#workflows"><Workflow size={17} /> {userRole === "contractor" ? "My repair tasks" : userRole === "authority" ? "Municipal workflows" : "Workflows & notifications"}</a>}
          {accessToken && <a className="nav-link" href="#driver-map"><MapPinned size={17} /> Driver map &amp; alerts</a>}
          {(userRole === "authority" || userRole === "platform_admin") && <a className="nav-link" href="#recurrence-reviews"><Activity size={17} /> Recurrence review</a>}
          {userRole === "platform_admin" && <a className="nav-link" href="#admin-operations"><ShieldCheck size={17} /> Administration</a>}
          {(!accessToken || userRole === "platform_admin") && <a className="nav-link" href="#services"><Server size={17} /> Services &amp; health</a>}
          {(!accessToken || userRole === "platform_admin") && <a className="nav-link" href="#location"><MapPinned size={17} /> GPS diagnostics</a>}
          {(!accessToken || userRole === "platform_admin") && <a className="nav-link" href="#roadmap"><Workflow size={17} /> Build roadmap</a>}
        </nav>
        <div className="sidebar-bottom">
          <div className="build-card"><div className="build-card-top"><span className="tiny-kicker">CURRENT BUILD</span><span className="module-chip">M08</span></div>
            <div className="build-title">Final integration &amp; operations</div><div className="build-copy">Live camera, role-specific workspaces, recurrence review and production-readiness checks.</div>
            <div className="progress-track"><div className="progress-fill" /></div><div className="progress-caption"><span>Module 08 of 08</span><span>100%</span></div>
          </div>
          <div className="side-footer"><ShieldCheck size={14} /> Privacy-first by design</div>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <header className="topbar"><div className="breadcrumbs"><span>RoadSight</span><ChevronRight size={14} /><strong>Overview</strong></div>
          <div className="topbar-right"><span className="dev-pill"><span className="dev-dot" /> LOCAL DEVELOPMENT</span>
            <button className="icon-button" onClick={() => void pollHealth(true)} disabled={checking} aria-label="Refresh service status" title="Refresh service status"><RefreshCw size={16} className={checking ? "spin" : ""} /></button>
            <div className="avatar">RS</div>
          </div>
        </header>

        <section className="welcome-row"><div><div className="eyebrow"><span className="eyebrow-line" /> MODULE 08 · FINAL INTEGRATION</div>
          <h1>Road intelligence,<br /><span>ready for the real world.</span></h1>
          <p className="welcome-copy">Analyze road media, review evidence-backed hazards, coordinate repairs and inform drivers. Role-specific actions are enforced by the API; AI predictions remain separate from official decisions.</p>
        </div>
        <div className={`overall-card ${healthState}`}><div className="overall-icon">{healthState === "ok" ? <CheckCircle2 size={20} /> : healthState === "error" ? <CircleAlert size={20} /> : <Activity size={20} />}</div>
          <div><div className="overall-label">SYSTEM HEALTH</div><div className="overall-status">{healthState === "ok" ? "Core services online" : healthState === "error" ? "Needs attention" : "Checking services"}</div><div className="overall-time">{formatAge(lastCheck)}</div></div>
        </div></section>

        <AuthPanel onSessionChange={handleSessionChange} />
        {accessToken && <section className="role-workspace-banner"><span className="role-workspace-kicker">YOUR WORKSPACE</span><strong>{userRole === "citizen" ? "Report and track road hazards" : userRole === "authority" ? "Municipality operations" : userRole === "contractor" ? "Assigned repair work" : "Platform operations"}</strong><span>{userRole === "citizen" ? "Analyze media, submit evidence, follow your reports and check reviewed hazards." : userRole === "authority" ? "Review incidents, assess severity, coordinate repairs and inspect recurrence candidates." : userRole === "contractor" ? "Work only on assigned jobs, submit repair evidence and follow rework requests." : "Monitor service health, provision organizations and users, and oversee cross-platform workflows."}</span></section>}
        {(!userRole || userRole === "citizen" || userRole === "platform_admin") && <DetectionPanel accessToken={accessToken} />}
        {userRole === "citizen" && <SightingHistoryPanel accessToken={accessToken} />}
        {(userRole === "authority" || userRole === "platform_admin") && <IncidentBoardPanel accessToken={accessToken} />}
        {accessToken && <WorkflowsPanel accessToken={accessToken} />}
        {accessToken && <DriverMapPanel accessToken={accessToken} />}
        {(userRole === "authority" || userRole === "platform_admin") && <RecurrenceReviewPanel accessToken={accessToken} role={userRole} />}
        {userRole === "platform_admin" && <AdminOperationsPanel accessToken={accessToken} />}

        {(!accessToken || userRole === "platform_admin") && <>
        <section className="metric-grid">
          <article className="metric-card"><div className="metric-heading"><span>Service health</span><span className="metric-icon blue"><Activity size={17} /></span></div><div className="metric-number">{serviceItems.filter((item) => item.state === "ok").length}<span> / 4</span></div><div className="metric-foot"><span className="mini-good"><ArrowUpRight size={13} /> Live checks</span><span>10 sec refresh</span></div></article>
          <article className="metric-card"><div className="metric-heading"><span>Spatial engine</span><span className="metric-icon violet"><Globe2 size={17} /></span></div><div className="metric-word">{readiness?.services?.database?.postgis ? "PostGIS" : "Pending"}</div><div className="metric-foot"><span>Geographic queries</span><span className="foot-dot" /></div></article>
          <article className="metric-card"><div className="metric-heading"><span>Inference engine</span><span className="metric-icon mint"><Cpu size={17} /></span></div><div className="metric-word">YOLO</div><div className="metric-foot"><span>Checkpoint required</span><span className="foot-dot amber" /></div></article>
          <article className="metric-card"><div className="metric-heading"><span>Location data</span><span className="metric-icon orange"><LocateFixed size={17} /></span></div><div className="metric-word">{location ? "Acquired" : "Opt-in"}</div><div className="metric-foot"><span>Permission required</span><span className="foot-dot" /></div></article>
        </section>

        <section className="content-grid"><div className="left-column">
          <article className="panel" id="services"><div className="panel-header"><div><div className="panel-title">Service monitor</div><div className="panel-subtitle">Live view of the local application stack</div></div>
            <button className="text-button" onClick={() => void pollHealth(true)} disabled={checking}>Refresh <RefreshCw size={13} /></button></div>
            <div className="service-list">{serviceItems.map((service) => {
              const Icon = service.icon; const health = service.health;
              const secondary = service.key === "database" && health?.postgis ? `PostGIS ${health.postgis}`
                : service.key === "ml_service" && health?.model_loaded === false ? "Online · waiting for checkpoint"
                : service.key === "database" && health?.database ? `Database: ${health.database}` : service.detail;
              return <div className="service-row" key={service.key}>
                <div className={`service-icon ${service.key}`}><Icon size={18} /></div>
                <div className="service-text"><div className="service-name">{service.label}</div><div className="service-detail">{secondary}</div></div>
                <div className={`service-status ${service.state}`}><StateDot state={service.state} /><span>{service.state === "ok" ? "Online" : service.state === "error" ? "Offline" : service.state === "unknown" ? "Unknown" : "Checking"}</span></div>
              </div>;
            })}</div>
            {readiness?.note && <div className="inline-note"><CircleAlert size={15} /> {readiness.note}</div>}
            <div className="panel-bottom"><span><Wifi size={14} /> Readiness checks · 10 sec refresh</span><span>{formatAge(lastCheck)}</span></div>
          </article>

          <article className="panel location-panel" id="location"><div className="panel-header"><div><div className="panel-title">Device location diagnostics</div><div className="panel-subtitle">Optional browser location diagnostic for sighting capture</div></div><span className="privacy-tag"><ShieldCheck size={13} /> LOCAL ONLY</span></div>
            <div className="location-inner"><div className="location-visual"><div className="radar-ring ring-one" /><div className="radar-ring ring-two" /><div className="radar-ring ring-three" /><div className="radar-center"><LocateFixed size={25} /></div><span className="radar-cross cross-x" /><span className="radar-cross cross-y" /></div>
              <div className="location-details"><div className="location-heading">{location ? "Device position acquired" : "Location is not being tracked"}</div><p>{locationMessage}</p>
                {location && <div className="coords-grid">
                  <div className="coord-item"><span>LATITUDE</span><strong>{location.latitude.toFixed(6)}</strong></div>
                  <div className="coord-item"><span>LONGITUDE</span><strong>{location.longitude.toFixed(6)}</strong></div>
                  <div className="coord-item"><span>REPORTED ACCURACY</span><strong>± {Math.round(location.accuracy)} m</strong></div>
                  <div className="coord-item"><span>SAMPLE TIME</span><strong>{new Date(location.capturedAt).toLocaleTimeString()}</strong></div>
                </div>}
                <div className="location-actions"><button className="primary-button" onClick={testLocation} disabled={locationBusy}><LocateFixed size={16} /> {locationBusy ? "Requesting location…" : "Test device location"}</button>
                  {location && <button className="subtle-button" onClick={() => { setLocation(null); setLocationMessage("Location sample cleared from this page. No coordinates were sent to the server."); }}>Clear sample</button>}</div>
                {locationError && <div className="error-help"><TriangleAlert size={14} /> {locationMessage}</div>}
              </div>
            </div>
            <div className="location-policy"><BellRing size={15} /><div><strong>Important for uploaded media</strong><span>The uploader's current position is not necessarily where an older photo or video was recorded. Module 04 requires an explicit location choice and records how that location was supplied.</span></div></div>
          </article>
        </div>

        <aside className="right-column">
          <article className="panel architecture-panel"><div className="panel-header"><div><div className="panel-title">System foundation</div><div className="panel-subtitle">Separated services, clear responsibilities</div></div></div>
            <div className="architecture-flow">
              <div className="arch-node"><div className="arch-node-icon web-icon"><Globe2 size={17} /></div><div><strong>React + TypeScript</strong><span>Role-based workspaces, live detection and maps</span></div><CheckCircle2 size={15} className="arch-check" /></div><div className="arch-connector" />
              <div className="arch-node"><div className="arch-node-icon api-icon"><Server size={17} /></div><div><strong>Express API</strong><span>Auth, incidents, workflows and recurrence review</span></div><CheckCircle2 size={15} className="arch-check" /></div><div className="arch-connector" />
              <div className="arch-node"><div className="arch-node-icon db-icon"><Database size={17} /></div><div><strong>PostGIS + Redis</strong><span>Spatial data and job foundation</span></div><ArrowDownRight size={15} className="arch-muted" /></div><div className="arch-connector" />
              <div className="arch-node"><div className="arch-node-icon ml-icon"><Cpu size={17} /></div><div><strong>FastAPI ML service</strong><span>YOLO image and sampled-video inference</span></div><ArrowDownRight size={15} className="arch-muted" /></div>
            </div>
            <div className="architecture-foot"><span className="pulse-small" /> <span>Docker Compose · Local network</span></div>
          </article>

          <article className="panel roadmap-panel" id="roadmap"><div className="panel-header"><div><div className="panel-title">Build roadmap</div><div className="panel-subtitle">One verifiable module at a time</div></div><FileSearch size={17} className="header-muted" /></div>
            <div className="roadmap-list">{roadmap.map((item) => <div className="roadmap-item" key={item.number}>
              <div className={`roadmap-number ${item.status === "COMPLETE" ? "done" : item.status === "CURRENT" ? "next" : ""}`}>{item.number}</div>
              <div className="roadmap-text"><div className="roadmap-title">{item.title}</div><p>{item.text}</p><span className={`roadmap-status ${item.status === "COMPLETE" ? "done" : item.status === "CURRENT" ? "next" : ""}`}>{item.status}</span></div>
            </div>)}</div>
          </article>
        </aside></section>
        </>}
        <footer className="page-footer"><span>© RoadSight · Module 08 Final Integration</span><span><ShieldCheck size={13} /> GPS is read only on request; coordinates persist only when you save a sighting</span></footer>
      </main>
    </div>
  );
}
