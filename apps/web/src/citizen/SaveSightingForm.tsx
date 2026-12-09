import { useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, LocateFixed, TriangleAlert } from "lucide-react";

type Mode = "exif" | "device_gps" | "manual_pin" | "unknown";
type Receipt = { request_id: string; media_type: "image" | "video"; sighting_receipt?: string };
type Saved = { id: string; location_source: string; latitude: number | null; longitude: number | null; review_status: string };
const OPTIONS: Array<[Mode, string, string]> = [
  ["exif", "Photo location (EXIF)", "Use GPS embedded in this photo. No fallback if it is missing."],
  ["device_gps", "My current location", "Only if you are at or near where this was recorded."],
  ["manual_pin", "Enter coordinates", "Type the latitude and longitude of the pothole."],
  ["unknown", "Location unknown", "Saved without coordinates; needs follow-up."],
];
const msg = (p: { message?: string; detail?: { message?: string } | string; error?: string }, f: string) => (typeof p.detail === "string" ? p.detail : p.detail?.message ?? p.message ?? p.error ?? f);

/** Saves analysed media as evidence. Live-camera frames take their location from the signed receipt (no manual choices). */
export default function SaveSightingForm({ accessToken, file, result, liveCapture }: { accessToken: string | null; file: File | null; result: Receipt; liveCapture?: { locationVerified: boolean } }) {
  const [mode, setMode] = useState<Mode>(result.media_type === "image" ? "exif" : "manual_pin");
  const [lat, setLat] = useState(""); const [lng, setLng] = useState(""); const [acc, setAcc] = useState(""); const [obs, setObs] = useState("");
  const [gpsBusy, setGpsBusy] = useState(false); const [busy, setBusy] = useState(false); const [consent, setConsent] = useState(false);
  const [error, setError] = useState(""); const [saved, setSaved] = useState<Saved | null>(null);

  useEffect(() => { setMode(result.media_type === "image" ? "exif" : "manual_pin"); setLat(""); setLng(""); setAcc(""); setObs(""); setConsent(false); setError(""); setSaved(null); }, [result.request_id, result.media_type]);

  const useGps = () => {
    setError("");
    if (!navigator.geolocation) { setError("This browser does not provide location. Enter coordinates manually."); return; }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition((p) => { setLat(p.coords.latitude.toFixed(7)); setLng(p.coords.longitude.toFixed(7)); setAcc(String(Math.round(p.coords.accuracy * 10) / 10)); setObs(new Date(p.timestamp).toISOString()); setGpsBusy(false); },
      (e) => { setGpsBusy(false); setError(e.code === 1 ? "Location permission was denied. Enable it or enter coordinates." : e.code === 3 ? "The location request timed out. Try again." : "Your location is unavailable right now."); },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 });
  };

  const save = async (e: FormEvent) => {
    e.preventDefault(); setError(""); setSaved(null);
    if (!accessToken) return setError("Sign in first to save a sighting.");
    if (!file) return setError("The analysed file is no longer selected. Run detection again.");
    if (!result.sighting_receipt) return setError("No signed detection receipt was returned. Run detection again.");
    if (!consent) return setError("Confirm that you agree to store this media as evidence.");
    if (!liveCapture && (mode === "device_gps" || mode === "manual_pin") && (!lat.trim() || !lng.trim())) return setError("Provide both latitude and longitude, or choose another location option.");
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file, file.name); body.append("receipt", result.sighting_receipt);
      body.append("locationMode", liveCapture ? "live_camera" : mode); body.append("consentToStoreMedia", "true");
      if (!liveCapture && (mode === "device_gps" || mode === "manual_pin")) { body.append("latitude", lat); body.append("longitude", lng); }
      if (!liveCapture && mode === "device_gps") { body.append("accuracyM", acc); body.append("locationObservedAt", obs); }
      const r = await fetch(`/api/v1/sightings/${result.media_type}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body });
      const p = (await r.json().catch(() => ({}))) as { sighting?: Saved; message?: string };
      if (!r.ok || !p.sighting) throw new Error(msg(p, `Saving failed (HTTP ${r.status}).`));
      setSaved(p.sighting); window.dispatchEvent(new CustomEvent("roadsight:sighting-saved"));
    } catch (x) { setError(x instanceof Error ? x.message : "Could not save this sighting."); } finally { setBusy(false); }
  };

  if (saved) return (
    <div className="ssf-done" role="status"><CheckCircle2 size={22} aria-hidden="true" /><div><b>Saved and sent for review</b>
      <p>{saved.latitude !== null && saved.longitude !== null ? `Location recorded (${saved.location_source.replace(/_/g, " ")}).` : "Saved without coordinates; it will need follow-up."} An authority will review it before it becomes an official hazard.</p>
      <small>Reference {saved.id.slice(0, 8)}</small></div></div>);

  return (
    <form onSubmit={save} className="ssf" aria-label="Save as evidence">
      <h3>Save as evidence</h3>
      {liveCapture ? (
        <p className={`ssf-loc ${liveCapture.locationVerified ? "ok" : "warn"}`} role="status">{liveCapture.locationVerified ? "Location: device GPS recorded with this frame and validated by the server." : "No fresh, accurate GPS fix at capture. This will be saved without coordinates."}</p>
      ) : (
        <fieldset className="ssf-modes"><legend>Where was this captured?</legend>
          {OPTIONS.filter(([m]) => m !== "exif" || result.media_type === "image").map(([m, t, d]) => (
            <label key={m} className="ssf-opt" data-on={mode === m}><input type="radio" name={`loc-${result.request_id}`} checked={mode === m} onChange={() => { setMode(m); setError(""); }} /><span><b>{t}</b><small>{d}</small></span></label>))}
        </fieldset>)}
      {!liveCapture && mode === "device_gps" && <button type="button" className="btn btn-sm" onClick={useGps} disabled={gpsBusy}><LocateFixed size={16} aria-hidden="true" /> {gpsBusy ? "Getting location…" : "Use my current location"}</button>}
      {!liveCapture && (mode === "device_gps" || mode === "manual_pin") && (
        <div className="ssf-grid"><label className="field">Latitude<input inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="16.7050000" /></label>
          <label className="field">Longitude<input inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} placeholder="74.2433000" /></label>
          {mode === "device_gps" && <label className="field">Accuracy (m)<input inputMode="decimal" value={acc} onChange={(e) => setAcc(e.target.value)} /></label>}</div>)}
      {!liveCapture && mode === "device_gps" && <p className="wf-note">Browser-reported, not hardware-attested.</p>}
      <label className="as-row"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>I agree to store this media as evidence linked to this report.</span></label>
      {error && <p className="wf-err" role="alert" style={{ margin: 0, padding: "10px 14px", borderRadius: 12, display: "flex", gap: 8 }}><TriangleAlert size={16} aria-hidden="true" style={{ flex: "none", marginTop: 3 }} />{error}</p>}
      <button className="btn btn-primary" type="submit" disabled={!accessToken || !file || busy || !consent}>{busy ? "Saving…" : "Save sighting and evidence"}</button>
    </form>
  );
}
