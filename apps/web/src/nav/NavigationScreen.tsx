import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Flag, LocateFixed, Navigation, RotateCcw, Search, TriangleAlert, Volume2, VolumeX, X } from "lucide-react";
import NavMap, { type MapHazard } from "./NavMap";
import { buildRoute, project, remainingLine, type LngLat, type Route } from "./geo";
import { formatDistance, formatDuration, guidanceAt, instructionFor, type Step } from "./guidance";
import { OffRouteDetector } from "./offroute";
import { HazardAlertEngine, type HazardAhead, type Severity, type VoiceMode } from "./alerts";
import { primeVoice, speak, speechSupported, stopSpeech } from "./speech";
import { usePosition } from "./usePosition";
import { useLiveCapture } from "../citizen/useLiveCapture";
import { useAutoSave } from "../citizen/useAutoSave";
import AutoSavePanel from "../citizen/AutoSavePanel";
import "../styles/nav.css";

type ApiHazard = { id: string; title: string; severity: string | null; status: string; latitude: number; longitude: number; updated_at: string; reviewed?: boolean };
type Trip = { route: Route; steps: Step[]; durationS: number };
type Phase = "plan" | "preview" | "navigating" | "arrived" | "summary";
type Hit = { label: string; latitude: number; longitude: number };
const sev = (v: string | null): Severity => (v === "severe" || v === "moderate" || v === "minor" ? v : null);
const SEV_LABEL: Record<string, string> = { severe: "Severe", moderate: "Moderate", minor: "Minor" };

function ManeuverIcon({ step }: { step: Step | null }) {
  const p = { size: 40, "aria-hidden": true } as const;
  if (!step) return <Flag {...p} />;
  if (step.type === "arrive") return <Flag {...p} />;
  switch (step.modifier) {
    case "left": case "sharp left": return <CornerUpLeft {...p} />;
    case "right": case "sharp right": return <CornerUpRight {...p} />;
    case "slight left": return <ArrowUpLeft {...p} />;
    case "slight right": return <ArrowUpRight {...p} />;
    case "uturn": return <RotateCcw {...p} />;
    default: return <ArrowUp {...p} />;
  }
}

export default function NavigationScreen({ accessToken }: { accessToken: string }) {
  const tokenRef = useRef(accessToken); tokenRef.current = accessToken;
  const { pos, status: gpsStatus, start: startGps } = usePosition();
  const [phase, setPhase] = useState<Phase>("plan");
  const [dest, setDest] = useState<LngLat | null>(null);
  const [destLabel, setDestLabel] = useState("");
  const [query, setQuery] = useState(""); const [hits, setHits] = useState<Hit[]>([]); const [searching, setSearching] = useState(false);
  const [trip, setTrip] = useState<Trip | null>(null);
  const [hazards, setHazards] = useState<ApiHazard[]>([]);
  const [nearby, setNearby] = useState<ApiHazard[]>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [rerouting, setRerouting] = useState(false);
  const [along, setAlong] = useState(0);
  const [visible, setVisible] = useState<HazardAhead[]>([]);
  const [lastSpoken, setLastSpoken] = useState("");
  const [voice, setVoice] = useState<VoiceMode>("severe");
  const [follow, setFollow] = useState(true);
  const [record, setRecord] = useState(false);
  const auto = useAutoSave(accessToken);
  const cap = useLiveCapture(accessToken, 0.25, auto.offer);
  // If location permission was already granted, start tracking immediately so nearby hazards load without an extra tap.
  useEffect(() => { navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((p) => { if (p.state === "granted") startGps(); }).catch(() => undefined); }, [startGps]);
  const engine = useRef(new HazardAlertEngine("severe"));
  const detector = useRef(new OffRouteDetector());
  const nearbyAt = useRef<LngLat | null>(null);
  const alongRef = useRef(0);

  const api = useCallback(async <T,>(path: string, body?: unknown): Promise<T> => {
    const r = await fetch(path, { method: body === undefined ? "GET" : "POST", headers: { Authorization: `Bearer ${tokenRef.current}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((j as { message?: string }).message ?? `Request failed (HTTP ${r.status}).`);
    return j as T;
  }, []);

  // Projected hazards along the active route.
  const projected = useMemo(() => (trip ? hazards.map((h) => ({ h, p: project(trip.route, [h.longitude, h.latitude]) })) : []), [trip, hazards]);
  const mapHazards: MapHazard[] = useMemo(() => {
    const base: MapHazard[] = (trip ? projected : nearby.map((h) => ({ h, p: null }))).map(({ h }) => ({ id: h.id, lng: h.longitude, lat: h.latitude, severity: h.severity === "unassessed" ? null : h.severity, kind: h.reviewed === false ? "candidate" as const : "reviewed" as const }));
    const mine: MapHazard[] = auto.records.filter((r) => r.state !== "failed").map((r) => ({ id: `mine-${r.id}`, lng: r.lng, lat: r.lat, severity: null, kind: "mine" as const }));
    return [...base, ...mine];
  }, [projected, nearby, trip, auto.records]);
  const guidance = useMemo(() => (trip && phase === "navigating" ? guidanceAt(trip.route, trip.steps, trip.durationS, along) : null), [trip, phase, along]);

  const requestRoute = useCallback(async (from: LngLat, to: LngLat, reroute = false) => {
    setError(""); reroute ? setRerouting(true) : setBusy(true);
    try {
      const d = await api<{ route: { geometry: { coordinates: LngLat[] }; steps: Step[]; durationSeconds: number }; hazards: ApiHazard[] }>("/api/v1/driver/navigate/route",
        { start: { latitude: from[1], longitude: from[0] }, end: { latitude: to[1], longitude: to[0] }, includeUnreviewed: true });
      const route = buildRoute(d.route.geometry.coordinates);
      setTrip({ route, steps: d.route.steps, durationS: d.route.durationSeconds }); setHazards(d.hazards);
      alongRef.current = 0; setAlong(0); detector.current.reset();
      if (!reroute) setPhase("preview");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not calculate a route."); if (reroute) speak("Rerouting failed. Check your connection."); }
    finally { setBusy(false); setRerouting(false); }
  }, [api]);

  // Nearby hazards while planning (read-only endpoint).
  useEffect(() => {
    if (phase !== "plan" || !pos) return;
    const here: LngLat = [pos.lng, pos.lat];
    if (nearbyAt.current && Math.hypot((here[0] - nearbyAt.current[0]) * 105_000, (here[1] - nearbyAt.current[1]) * 110_000) < 500) return;
    nearbyAt.current = here;
    api<{ hazards: ApiHazard[] }>(`/api/v1/driver/nearby?lat=${pos.lat}&lon=${pos.lng}&radiusM=2000&includeUnreviewed=true`).then((d) => setNearby(d.hazards)).catch(() => undefined);
  }, [phase, pos, api]);

  // Navigation tick.
  useEffect(() => {
    if (phase !== "navigating" || !trip || !pos || pos.accuracyM > 100) return;
    const pr = project(trip.route, [pos.lng, pos.lat]);
    alongRef.current = pr.alongM; setAlong(pr.alongM);
    const g = guidanceAt(trip.route, trip.steps, trip.durationS, pr.alongM);
    if (g.arrived) { setPhase("arrived"); speak("You have arrived."); cap.stop(); return; }
    if (dest && !rerouting && detector.current.update(pr.offsetM, pos.accuracyM, Date.now())) { speak("Rerouting."); void requestRoute([pos.lng, pos.lat], dest, true); return; }
    const ahead: HazardAhead[] = projected.map(({ h, p }) => ({ id: h.id, severity: sev(h.severity), status: h.status, distanceAheadM: p.alongM - pr.alongM, reviewed: h.reviewed !== false }));
    const out = engine.current.evaluate(ahead, Date.now());
    setVisible(out.visible); if (out.speak) { speak(out.speak); setLastSpoken(out.speak); }
  }, [pos, phase, trip, projected, dest, rerouting, requestRoute, cap]);

  // Refresh hazard statuses for the remaining route every 2 minutes.
  useEffect(() => {
    if (phase !== "navigating" || !trip) return;
    const t = window.setInterval(() => {
      const line = remainingLine(trip.route, alongRef.current);
      api<{ hazards: ApiHazard[] }>("/api/v1/driver/navigate/hazards", { coordinates: line, includeUnreviewed: true }).then((d) => setHazards(d.hazards)).catch(() => undefined);
    }, 120_000);
    return () => window.clearInterval(t);
  }, [phase, trip, api]);

  // Keep the screen awake while navigating (best effort).
  useEffect(() => {
    if (phase !== "navigating") return;
    let lock: { release: () => Promise<void> } | null = null;
    (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => undefined);
    return () => { void lock?.release().catch(() => undefined); };
  }, [phase]);
  useEffect(() => () => stopSpeech(), []);
  useEffect(() => { engine.current.voice = voice; if (voice === "off") stopSpeech(); }, [voice]);

  const search = async (e: React.FormEvent) => {
    e.preventDefault(); setError(""); setSearching(true); setHits([]);
    try { const d = await api<{ results: Hit[] }>(`/api/v1/driver/geocode?q=${encodeURIComponent(query)}`); setHits(d.results); if (d.results.length === 0) setError("No places found. Try a different name or tap the map."); }
    catch (err) { setError(err instanceof Error ? err.message : "Search failed."); } finally { setSearching(false); }
  };
  const choose = (p: LngLat, label: string) => { setDest(p); setDestLabel(label); setHits([]); setTrip(null); setPhase("plan"); };
  const begin = () => {
    primeVoice(); engine.current.reset(); setFollow(true); setPhase("navigating"); auto.reset();
    if (record && auto.consent) { auto.setEnabled(true); void cap.start(); cap.setAuto(true); } // camera starts from this tap (browser rule)
  };
  const finish = () => { stopSpeech(); cap.stop(); auto.reset(); setPhase("plan"); setTrip(null); setHazards([]); setVisible([]); setFollow(true); };
  const end = () => { stopSpeech(); cap.stop(); if (auto.records.length > 0) setPhase("summary"); else finish(); };
  const here: LngLat | null = pos ? [pos.lng, pos.lat] : null;
  const gpsText = gpsStatus === "ok" ? `GPS ±${Math.round(pos?.accuracyM ?? 0)} m` : gpsStatus === "requesting" ? "Finding GPS…" : gpsStatus === "stale" ? "GPS signal lost" : gpsStatus === "denied" ? "Location permission denied" : gpsStatus === "unsupported" ? "Location not supported" : gpsStatus === "error" ? "GPS unavailable" : "Location off";
  const top = visible[0];

  return (
    <div className="nv">
      <div className="nv-stage">
        <NavMap position={pos} follow={phase === "navigating" && follow} headingUp={phase === "navigating"} route={trip?.route.coords ?? null} hazards={mapHazards} destination={dest}
          onTap={(p) => { if (phase === "plan" || phase === "preview") choose(p, ""); }} onUserMove={() => setFollow(false)} />
      {phase === "plan" && (
        <section className="nv-plan nv-float" aria-label="Choose destination">
          <form onSubmit={search} className="nv-search" role="search">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a place, or tap the map" aria-label="Destination" minLength={3} maxLength={120} />
            <button type="submit" disabled={searching || query.trim().length < 3} aria-label="Search"><Search size={18} aria-hidden="true" /></button>
          </form>
          {hits.length > 0 && <ul className="nv-hits">{hits.map((h) => <li key={`${h.latitude},${h.longitude}`}><button type="button" onClick={() => choose([h.longitude, h.latitude], h.label)}>{h.label}</button></li>)}</ul>}
          <div className="nv-row">
            {gpsStatus === "idle" || gpsStatus === "denied" || gpsStatus === "error" ? <button type="button" className="nv-btn" onClick={startGps}><LocateFixed size={18} aria-hidden="true" /> Use my location</button> : <span className={`nv-chip ${gpsStatus === "ok" ? "ok" : "warn"}`}>{gpsText}</span>}
            {dest && <span className="nv-dest">To: <b>{destLabel || "Pinned location"}</b></span>}
            {dest && here && <button type="button" className="nv-btn primary" disabled={busy} onClick={() => void requestRoute(here, dest)}>{busy ? "Finding route…" : "Get route"}</button>}
            {dest && !here && <span className="nv-muted">Turn on location to get a route.</span>}
          </div>
        </section>
      )}
        {phase === "plan" && <ul className="nv-legend nv-float-legend" aria-label="Map legend"><li><i style={{ background: "#b42318" }} />Severe</li><li><i style={{ background: "#b45f06" }} />Moderate</li><li><i style={{ background: "#1f7a56" }} />Minor</li><li><i style={{ background: "#4b525e" }} />Reviewed, not rated</li><li><i style={{ background: "#7c3aed" }} />Unreviewed AI detection</li><li><i style={{ background: "#0e7490" }} />Recorded by you</li></ul>}
      {phase === "preview" && trip && (
        <section className="nv-panel nv-float nv-preview" aria-label="Route summary">
          <div><b>{formatDuration(trip.durationS)}</b> · {formatDistance(trip.route.total)} · to {destLabel || "pinned location"}</div>
          <p className="nv-muted">{hazards.length === 0 ? "No authority-reviewed hazards reported on this route. That does not mean the road is safe." : `${hazards.length} reported hazard${hazards.length > 1 ? "s" : ""} on this route (${hazards.filter((h) => h.severity === "severe").length} severe).`}</p>
          <label className="as-row"><input type="checkbox" checked={record} onChange={(e) => setRecord(e.target.checked)} /><span><b>Record potholes with the camera while driving</b>. Detected potholes are saved automatically with your live GPS location. Mount the phone with the camera facing the road.</span></label>
          {record && <AutoSavePanel auto={auto} compact />}
          {record && !auto.consent && <p className="nv-muted">Tick the consent box above to record.</p>}
          <div className="nv-row"><button type="button" className="nv-btn primary" disabled={record && !auto.consent} onClick={begin}><Navigation size={18} aria-hidden="true" /> Start navigation</button>
            <button type="button" className="nv-btn" onClick={() => { setTrip(null); setPhase("plan"); }}>Change destination</button></div>
        </section>
      )}


        <video ref={cap.videoRef} className={`nv-pip${cap.phase === "live" ? " on" : ""}`} playsInline muted autoPlay aria-label="Camera preview while recording potholes" />
        {phase === "navigating" && record && <div className="nv-rec" role="status">● {cap.phase === "live" ? "Recording" : cap.phase === "starting" ? "Starting camera…" : "Camera off"} · {auto.counts.saved} saved{auto.counts.failed > 0 ? ` · ${auto.counts.failed} failed` : ""}{cap.gps.status !== "ok" ? " · waiting for GPS" : ""}</div>}
        {phase === "navigating" && guidance && (
          <div className="nv-instr" role="status" aria-live="polite">
            <ManeuverIcon step={guidance.next} />
            <div><div className="nv-dist">{formatDistance(guidance.distanceToNextM)}</div><div className="nv-text">{guidance.next ? instructionFor(guidance.next) : "Continue to your destination"}</div></div>
          </div>
        )}
        {phase === "navigating" && gpsStatus === "stale" && <div className="nv-banner warn" role="alert">GPS signal lost. Guidance and hazard alerts are paused.</div>}
        {phase === "navigating" && rerouting && <div className="nv-banner" role="status">Rerouting…</div>}
        {phase === "navigating" && top && (
          <div className={`nv-hazard ${top.severity ?? "none"}`} role="alert">
            <TriangleAlert size={22} aria-hidden="true" />
            <div><b>{top.severity ? `${SEV_LABEL[top.severity]} pothole` : "Reported pothole"} · {formatDistance(top.distanceAheadM)}</b>
              <small>Authority-reviewed report{visible.length > 1 ? ` · ${visible.length - 1} more ahead` : ""}</small></div>
          </div>
        )}
        {phase === "navigating" && guidance && (
          <div className="nv-bottom">
            <div><b>{formatDuration(guidance.remainingS)}</b><small>ETA {new Date(Date.now() + guidance.remainingS * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {formatDistance(guidance.remainingM)}</small></div>
            <div className="nv-controls">
              {speechSupported() && <button type="button" className="nv-icon" onClick={() => setVoice(voice === "off" ? "severe" : "off")} aria-pressed={voice !== "off"} aria-label={voice === "off" ? "Turn voice alerts on" : "Mute voice alerts"}>{voice === "off" ? <VolumeX size={20} /> : <Volume2 size={20} />}</button>}
              {!follow && <button type="button" className="nv-icon" onClick={() => setFollow(true)} aria-label="Recenter on my position"><LocateFixed size={20} /></button>}
              <button type="button" className="nv-icon danger" onClick={end} aria-label="End navigation"><X size={20} /></button>
            </div>
          </div>
        )}
      </div>

      {(phase === "arrived" || phase === "summary") && (
        <section className="nv-panel" role="status" aria-label="Trip summary">
          <b>{phase === "arrived" ? "You have arrived." : "Navigation ended."}</b>
          {(auto.records.length > 0 || auto.counts.skippedNoGps > 0) ? <AutoSavePanel auto={auto} /> : <p className="nv-muted">No potholes were recorded on this trip.</p>}
          {auto.counts.saved > 0 && <p className="nv-muted">Saved detections appear on the map as teal markers and go to the municipality for review. They are AI candidates until reviewed.</p>}
          <div className="nv-row"><button type="button" className="nv-btn primary" onClick={finish}>Done</button></div>
        </section>)}

      {phase === "navigating" && (
        <section className="nv-panel" aria-label="Alert settings"><div className="nv-row">
          <label>Voice alerts <select value={voice} onChange={(e) => setVoice(e.target.value as VoiceMode)}><option value="severe">Authority-assessed severe only</option><option value="all">Severe and moderate</option><option value="candidates">Also unreviewed AI detections</option><option value="off">Off</option></select></label>
          {speechSupported() && voice !== "off" && <button type="button" className="nv-btn" onClick={() => { primeVoice(); speak("Voice alerts are on."); }}>Test voice</button>}
          {!speechSupported() && <span className="nv-muted">This browser cannot speak alerts. Visual alerts remain on.</span>}
          {lastSpoken && <span className="nv-muted">Last alert: {lastSpoken}</span>}
        </div></section>
      )}
      {error && <p className="nv-error" role="alert">{error}</p>}
      <p className="nv-note">Set your destination before you drive and do not use the screen while moving. Hazard data comes from authority-reviewed reports and may be incomplete: no report does not mean a road is safe. Navigation works only while this page is open and the screen is on. Map data © OpenStreetMap contributors.</p>
    </div>
  );
}
