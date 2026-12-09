import { useEffect, useState } from "react";
import { Camera, CircleStop, Pause, Play, ScanLine, Snowflake } from "lucide-react";
import DetectionOverlay from "../components/DetectionOverlay";
import SaveSightingForm from "./SaveSightingForm";
import { GPS_LABEL } from "../lib/useFreshGps";
import { useLiveCapture } from "./useLiveCapture";
import { useAutoSave } from "./useAutoSave";
import AutoSavePanel from "./AutoSavePanel";
import "../styles/capture.css";

const SHOW_BOXES_MS = 4000;

export default function CaptureScreen({ accessToken }: { accessToken: string }) {
  const [confidence, setConfidence] = useState(0.25);
  const auto = useAutoSave(accessToken);
  const c = useLiveCapture(accessToken, confidence, auto.offer);
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);

  const live = c.phase === "live";
  const age = c.result ? Date.now() - c.resultAt : Infinity;
  const showBoxes = c.result && (c.frozen || age < SHOW_BOXES_MS);
  const gpsOk = c.gps.status === "ok";
  const dims = c.result?.input;

  return (
    <div className="cs">
      <div className="cs-main">
      <div className="cs-chips" aria-live="polite">
        <span className={`cs-chip ${gpsOk ? "ok" : live ? "warn" : ""}`}><i />{GPS_LABEL[c.gps.status]}{c.gps.fix ? ` ±${Math.round(c.gps.fix.accuracyM)} m` : ""}</span>
        {c.result && <span className="cs-chip"><i />{c.result.model.device ?? "model"} · {Math.round(c.result.inference_ms)} ms</span>}
        {c.busy && <span className="cs-chip"><i />Analyzing…</span>}
      </div>

      <div className="cs-stage" style={c.frozen && dims ? { aspectRatio: `${dims.width} / ${dims.height}` } : undefined}>
        <video ref={c.videoRef} playsInline muted autoPlay aria-label="Live camera preview" style={{ visibility: c.frozen ? "hidden" : "visible" }} />
        {c.frozen && c.frame && <img className="cs-frozen" src={c.frame.url} alt="Frame that was analyzed" />}
        {showBoxes && dims && <div className="cs-overlay"><DetectionOverlay width={dims.width} height={dims.height} detections={c.result!.detections} /></div>}
        {!live && <div className="cs-empty"><Camera size={34} aria-hidden="true" /><p>{c.phase === "starting" ? "Opening camera and location…" : "Point the camera at the road ahead."}</p></div>}
      </div>

      {c.phase !== "live" && <p className="cs-hint">RoadSight will ask for <strong>camera</strong> and <strong>location</strong>. Location is attached to each analyzed frame so authorities know where the hazard is. Only single frames are uploaded, never video.</p>}
      {c.gps.status !== "ok" && live && <p className="cs-warn" role="status">Detections will be saved <strong>without a location</strong> until GPS is ready and accurate.</p>}
      {c.error && <p className="cs-error" role="alert">{c.error}</p>}

      <div className="cs-actions">
        {!live
          ? <button type="button" className="cs-primary" onClick={() => void c.start()} disabled={c.phase === "starting"}><Camera size={20} aria-hidden="true" /> Start camera</button>
          : <>
            <button type="button" className="cs-primary" onClick={() => c.setAuto(!c.auto)} disabled={c.frozen} aria-pressed={c.auto}>{c.auto ? <><Pause size={20} aria-hidden="true" /> Pause detection</> : <><Play size={20} aria-hidden="true" /> Detect continuously</>}</button>
            <button type="button" className="cs-secondary" onClick={() => void c.analyze()} disabled={c.busy || c.auto || c.frozen}><ScanLine size={18} aria-hidden="true" /> Analyze once</button>
            <button type="button" className="cs-secondary" onClick={c.stop}><CircleStop size={18} aria-hidden="true" /> Stop</button>
          </>}
      </div>

      </div>
      <div className="cs-side">
      <AutoSavePanel auto={auto} />

      {live && <details className="cs-settings"><summary>Detection settings</summary>
        <label>Minimum confidence: <strong>{Math.round(confidence * 100)}%</strong>
          <input type="range" min={0.05} max={0.9} step={0.05} value={confidence} onChange={(e) => setConfidence(Number(e.target.value))} /></label>
        <small>Lower finds more candidates and more false alarms. Frames are sent about every 3 seconds.</small></details>}

      {c.result && (
        <section className="cs-result" aria-label="Detection result">
          <h2>{c.result.detection_count === 0 ? "No pothole candidates in this frame" : `${c.result.detection_count} pothole candidate${c.result.detection_count > 1 ? "s" : ""}`}</h2>
          {c.result.detections.length > 0 && <ul>{c.result.detections.map((d, i) => <li key={i}><span>{d.class_name}</span><b>{Math.round(d.confidence * 100)}%</b></li>)}</ul>}
          <p className="rs-muted">AI findings are candidates. Severity and repairs are decided by authorities after review. No detection does not prove the road is safe.</p>
          {c.result.detection_count > 0 && c.frame && !c.frozen && <button type="button" className="cs-primary" onClick={c.freeze}><Snowflake size={18} aria-hidden="true" /> Review &amp; save this frame</button>}
        </section>
      )}

      {c.frozen && c.frame && c.result && (
        <section className="cs-save" aria-label="Save sighting">
          <SaveSightingForm accessToken={accessToken} file={c.frame.file} liveCapture={{ locationVerified: c.result.capture_location?.status === "verified" }}
            result={{ request_id: c.result.request_id, media_type: "image", sighting_receipt: c.result.sighting_receipt }} />
          <button type="button" className="cs-secondary" onClick={c.resume}>Back to camera</button>
        </section>
      )}
      </div>
    </div>
  );
}
