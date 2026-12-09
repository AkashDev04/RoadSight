import { FormEvent, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Database, LocateFixed, MapPin, Save, ShieldCheck, Sparkles } from "lucide-react";

type LocationMode = "exif" | "device_gps" | "manual_pin" | "unknown";
type DetectionReceiptResult = {
  request_id: string;
  media_type: "image" | "video";
  sighting_receipt?: string;
};
type SavedSighting = {
  id: string;
  location_source: string;
  latitude: number | null;
  longitude: number | null;
  review_status: string;
};
type ApiFailure = { error?: string; message?: string; detail?: { message?: string } | string };

function errorMessage(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) return fallback;
  const value = payload as ApiFailure;
  if (typeof value.detail === "string") return value.detail;
  return value.detail?.message ?? value.message ?? value.error ?? fallback;
}

export default function SightingCapturePanel({
  accessToken,
  file,
  result,
  liveCapture,
}: {
  accessToken: string | null;
  file: File | null;
  result: DetectionReceiptResult;
  /** Live-camera frame: location comes from the signed receipt, not from this form. */
  liveCapture?: { locationVerified: boolean };
}) {
  const [mode, setMode] = useState<LocationMode>(result.media_type === "image" ? "exif" : "manual_pin");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [accuracyM, setAccuracyM] = useState("");
  const [locationObservedAt, setLocationObservedAt] = useState("");
  const [gpsBusy, setGpsBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [saved, setSaved] = useState<SavedSighting | null>(null);

  useEffect(() => {
    setMode(result.media_type === "image" ? "exif" : "manual_pin");
    setLatitude(""); setLongitude(""); setAccuracyM(""); setLocationObservedAt("");
    setConsent(false); setError(""); setSuccess(""); setSaved(null);
  }, [result.request_id, file?.name, file?.size, result.media_type]);

  const getDeviceGps = () => {
    setError(""); setSuccess("");
    if (!navigator.geolocation) {
      setError("This browser does not provide geolocation. Enter coordinates manually or save without a location.");
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition((position) => {
      setLatitude(position.coords.latitude.toFixed(7));
      setLongitude(position.coords.longitude.toFixed(7));
      setAccuracyM(String(Math.round(position.coords.accuracy * 10) / 10));
      setLocationObservedAt(new Date(position.timestamp).toISOString());
      setMode("device_gps");
      setGpsBusy(false);
    }, (cause) => {
      setGpsBusy(false);
      const message = cause.code === 1 ? "Location permission was denied. Enable location permission or enter a manual pin." : cause.code === 3 ? "The location request timed out. Try again or enter a manual pin." : "The browser could not determine your current location.";
      setError(message);
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  };

  const saveSighting = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(""); setSuccess(""); setSaved(null);
    if (!accessToken) { setError("Sign in first to save a sighting."); return; }
    if (!file) { setError("The analyzed media file is no longer selected. Run detection again."); return; }
    const receipt = result.sighting_receipt;
    if (!receipt) { setError("The API did not return a signed detection receipt. Rebuild/restart the Module 04 API, then run detection again."); return; }
    if (!consent) { setError("Confirm that you agree to store this media as evidence for the sighting."); return; }
    if (!liveCapture && (mode === "device_gps" || mode === "manual_pin") && (!latitude.trim() || !longitude.trim())) {
      setError("Provide both latitude and longitude, or choose another location mode."); return;
    }
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file, file.name);
      body.append("receipt", receipt);
      body.append("locationMode", liveCapture ? "live_camera" : mode);
      body.append("consentToStoreMedia", "true");
      if (!liveCapture && (mode === "device_gps" || mode === "manual_pin")) {
        body.append("latitude", latitude);
        body.append("longitude", longitude);
      }
      if (!liveCapture && mode === "device_gps") {
        body.append("accuracyM", accuracyM);
        body.append("locationObservedAt", locationObservedAt);
      }
      const response = await fetch(`/api/v1/sightings/${result.media_type}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body,
      });
      const payload = await response.json().catch(() => ({})) as { sighting?: SavedSighting; message?: string } & ApiFailure;
      if (!response.ok || !payload.sighting) throw new Error(errorMessage(payload, `Saving sighting failed with HTTP ${response.status}.`));
      setSaved(payload.sighting);
      setSuccess(payload.message ?? "Sighting saved and queued for review.");
      window.dispatchEvent(new CustomEvent("roadsight:sighting-saved"));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this sighting.");
    } finally {
      setBusy(false);
    }
  };

  return <section className="sighting-capture" aria-labelledby="sighting-capture-title">
    <div className="sighting-capture-heading">
      <div className="sighting-capture-icon"><MapPin size={17} /></div>
      <div><div className="sighting-kicker">MODULE 04 · LOCATION & EVIDENCE</div><h3 id="sighting-capture-title">Save as a road-hazard sighting</h3>
        <p>Save the exact analyzed media, a compact signed detection summary and the location provenance. The sighting starts as pending review; Module 05 will handle duplicate matching.</p></div>
    </div>

    <form onSubmit={saveSighting} className="sighting-form">
      {liveCapture && <p role="status" className={`live-gps-badge ${liveCapture.locationVerified ? "live-gps-ok" : "live-gps-weak"}`}>
        {liveCapture.locationVerified
          ? "Location: device GPS recorded with this frame (validated by the server)."
          : "Location unverified: no fresh, accurate GPS fix at capture. This sighting will be saved without coordinates."}</p>}
      <fieldset className="sighting-location-modes" hidden={!!liveCapture}>
        <legend>Where was this media captured?</legend>
        <label className={`sighting-mode-option ${mode === "exif" ? "selected" : ""}`}>
          <input type="radio" name={`location-mode-${result.request_id}`} value="exif" checked={mode === "exif"} onChange={() => { setMode("exif"); setError(""); }} disabled={result.media_type !== "image"} />
          <span><strong>Embedded photo GPS</strong><small>Use GPS metadata from this image only. No fallback if missing.</small></span>
        </label>
        <label className={`sighting-mode-option ${mode === "device_gps" ? "selected" : ""}`}>
          <input type="radio" name={`location-mode-${result.request_id}`} value="device_gps" checked={mode === "device_gps"} onChange={() => { setMode("device_gps"); setError(""); }} />
          <span><strong>Current device GPS</strong><small>Only use if the media was recorded at or near your current position.</small></span>
        </label>
        <label className={`sighting-mode-option ${mode === "manual_pin" ? "selected" : ""}`}>
          <input type="radio" name={`location-mode-${result.request_id}`} value="manual_pin" checked={mode === "manual_pin"} onChange={() => { setMode("manual_pin"); setError(""); }} />
          <span><strong>Manual coordinates</strong><small>Enter coordinates for the location shown in the media.</small></span>
        </label>
        <label className={`sighting-mode-option ${mode === "unknown" ? "selected" : ""}`}>
          <input type="radio" name={`location-mode-${result.request_id}`} value="unknown" checked={mode === "unknown"} onChange={() => { setMode("unknown"); setError(""); }} />
          <span><strong>Location unknown</strong><small>Save for follow-up; it will have no coordinates and remain unverified.</small></span>
        </label>
      </fieldset>

      {mode === "device_gps" && <div className="sighting-gps-fields">
        <button type="button" className="sighting-gps-button" onClick={getDeviceGps} disabled={gpsBusy}><LocateFixed size={15} /> {gpsBusy ? "Requesting GPS…" : "Get current device location"}</button>
        <div className="sighting-coordinate-grid">
          <label>Latitude<input inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="e.g. 16.7050000" required /></label>
          <label>Longitude<input inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="e.g. 74.2433000" required /></label>
          <label>Reported accuracy (m)<input inputMode="decimal" value={accuracyM} onChange={(event) => setAccuracyM(event.target.value)} placeholder="GPS accuracy" required /></label>
        </div>
        <p className="sighting-inline-note">GPS values are browser-reported, not hardware-attested. Capture timestamp: {locationObservedAt || "not acquired yet"}.</p>
      </div>}
      {mode === "manual_pin" && <div className="sighting-coordinate-grid">
        <label>Latitude<input inputMode="decimal" value={latitude} onChange={(event) => setLatitude(event.target.value)} placeholder="e.g. 16.7050000" required /></label>
        <label>Longitude<input inputMode="decimal" value={longitude} onChange={(event) => setLongitude(event.target.value)} placeholder="e.g. 74.2433000" required /></label>
      </div>}
      {mode === "exif" && <div className="sighting-inline-note"><Sparkles size={14} /> The server will parse supported embedded image GPS. If it is missing, you will be asked to select a different location mode.</div>}
      {mode === "unknown" && <div className="sighting-inline-note"><AlertTriangle size={14} /> This will be saved without coordinates and must be geolocated or reviewed later.</div>}

      <label className="sighting-consent"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>I agree to store this original media file locally as evidence associated with this report.</span></label>
      <button className="sighting-save-button" type="submit" disabled={!accessToken || !file || busy || !consent}>
        <Save size={15} /> {busy ? "Saving sighting…" : "Save sighting and evidence"}
      </button>
      {!accessToken && <p className="sighting-inline-note"><ShieldCheck size={14} /> Sign in is required to persist evidence.</p>}
      {error && <div className="sighting-message error"><AlertTriangle size={15} /><span>{error}</span></div>}
      {success && saved && <div className="sighting-message success"><CheckCircle2 size={15} /><span>{success}<br /><strong>Sighting ID: {saved.id}</strong> · {saved.location_source}{saved.latitude !== null && saved.longitude !== null ? ` · ${Number(saved.latitude).toFixed(6)}, ${Number(saved.longitude).toFixed(6)}` : " · no coordinates"}</span></div>}
    </form>
    <div className="sighting-privacy-note"><Database size={14} /><span>Evidence is stored in your local RoadSight evidence directory. The media's full EXIF payload and camera serial details are not retained; only an allowlisted metadata summary is persisted.</span></div>
  </section>;
}
