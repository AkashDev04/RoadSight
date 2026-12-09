import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Camera, CheckCircle2, CircleStop, LoaderCircle, Play, ShieldCheck, Video, VideoOff } from "lucide-react";
import DetectionOverlay, { type OverlayDetection } from "./DetectionOverlay";
import SightingCapturePanel from "./SightingCapturePanel";
import { GPS_LABEL, useFreshGps } from "../lib/useFreshGps";

type LiveImageResult = {
  capture_location?: { status: "verified" | "unverified"; reason?: string };
  request_id: string;
  sighting_receipt?: string;
  status: string;
  media_type: "image";
  filename: string;
  input: { width: number; height: number; size_bytes: number };
  inference_ms: number;
  detection_count: number;
  detections: OverlayDetection[];
  max_confidence: number | null;
  model: { device?: string | null; checkpoint_name?: string | null };
  interpretation: string;
  note: string;
};
type ApiFailure = { detail?: { message?: string; error?: string } | string; message?: string; error?: string };
type CameraMode = "idle" | "starting" | "live" | "analyzing" | "error";

function getError(payload: unknown, fallback: string): string {
  if (typeof payload !== "object" || payload === null) return fallback;
  const value = payload as ApiFailure;
  if (typeof value.detail === "string") return value.detail;
  return value.detail?.message ?? value.message ?? value.error ?? fallback;
}

export default function LiveCameraPanel({ accessToken, confidence, onConfidenceChange }: { accessToken: string | null; confidence: number; onConfidenceChange: (value: number) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastFrameUrlRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const runningRef = useRef(false);
  const [mode, setMode] = useState<CameraMode>("idle");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [autoAnalysis, setAutoAnalysis] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [lastFrameUrl, setLastFrameUrl] = useState<string | null>(null);
  const [lastFrameFile, setLastFrameFile] = useState<File | null>(null);
  const [result, setResult] = useState<LiveImageResult | null>(null);
  const [lastInferenceMs, setLastInferenceMs] = useState<number | null>(null);
  const [showBoundingBoxes, setShowBoundingBoxes] = useState(true);
  const gps = useFreshGps();

  const stopCamera = useCallback(() => {
    gps.stop();
    runningRef.current = false;
    setAutoAnalysis(false);
    const current = streamRef.current;
    if (current) current.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setStream(null);
    if (videoRef.current) videoRef.current.srcObject = null;
    setMode("idle");
    setNotice("Camera stopped and device tracks released.");
  }, []);

  const startCamera = useCallback(async () => {
    gps.start();
    setError(""); setNotice(""); setResult(null); setLastFrameFile(null);
    if (!accessToken) { setError("Sign in before running live-camera detection."); return; }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMode("error");
      setError("This browser does not expose camera access. Use a supported browser on localhost or HTTPS, or use image/video upload.");
      return;
    }
    setMode("starting");
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = nextStream;
      setStream(nextStream);
      runningRef.current = true;
      setMode("live");
      setNotice("Camera is live. Frames are analyzed only when you start controlled inference.");
    } catch (cause) {
      setMode("error");
      const name = cause instanceof DOMException ? cause.name : "";
      setError(name === "NotAllowedError"
        ? "Camera permission was denied. Allow camera access for this site, then retry."
        : name === "NotFoundError"
          ? "No camera was found on this device."
          : name === "NotReadableError"
            ? "The camera is busy in another application. Close the other app and retry."
            : "Could not start the camera. Check browser permissions and use localhost or HTTPS.");
    }
  }, [accessToken]);

  useEffect(() => {
    if (!stream || !videoRef.current) return;
    videoRef.current.srcObject = stream;
    void videoRef.current.play().catch(() => {
      setError("Camera stream opened, but playback was blocked. Press Play on the preview.");
    });
  }, [stream]);

  const analyzeFrame = useCallback(async () => {
    if (!accessToken || !runningRef.current || inFlightRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || video.videoWidth < 1 || video.videoHeight < 1) return;
    inFlightRef.current = true;
    setBusy(true);
    setError("");
    try {
      const scale = Math.min(1, 960 / video.videoWidth, 540 / video.videoHeight);
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Could not prepare a camera frame for inference.");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Could not encode the camera frame.")), "image/jpeg", 0.82));
      const frameFile = new File([blob], `roadsight-camera-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`, { type: "image/jpeg" });
      const form = new FormData();
      form.append("file", frameFile, frameFile.name);
      const response = await fetch(`/api/v1/detections/camera-frame?confidence=${confidence.toFixed(2)}`, {
        method: "POST",
        headers: (() => {
          const h: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
          const f = gps.getFreshFix();
          if (f) Object.assign(h, { "X-Capture-Lat": String(f.latitude), "X-Capture-Lng": String(f.longitude), "X-Capture-Accuracy-M": String(f.accuracyM), "X-Capture-Gps-Ts": String(f.gpsTimestamp), "X-Capture-Ts": String(Date.now()) });
          return h;
        })(),
        body: form,
        cache: "no-store",
      });
      const payload = await response.json().catch(() => ({})) as LiveImageResult | ApiFailure;
      if (!response.ok) {

        throw new Error(getError(payload, `Camera inference failed with HTTP ${response.status}.`));
      }
      const data = payload as LiveImageResult;
      if (data.media_type !== "image" || !Array.isArray(data.detections) || typeof data.request_id !== "string") {
        throw new Error("The inference service returned an unexpected image result.");
      }
      const previewUrl = URL.createObjectURL(blob);
      if (lastFrameUrlRef.current) URL.revokeObjectURL(lastFrameUrlRef.current);
      lastFrameUrlRef.current = previewUrl;
      setLastFrameUrl(previewUrl);
      setLastFrameFile(frameFile);
      setResult(data);
      setLastInferenceMs(data.inference_ms);
      setNotice(`Analyzed a real camera frame: ${data.detection_count} detection(s). Only this frame was sent; the full camera stream is not uploaded.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not analyze the camera frame.");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }, [accessToken, confidence]);

  useEffect(() => {
    if (!autoAnalysis || !stream) return;
    let cancelled = false;
    let timer: number | undefined;
    const loop = async () => {
      if (cancelled) return;
      await analyzeFrame();
      if (!cancelled) timer = window.setTimeout(() => void loop(), 3000);
    };
    void loop();
    return () => { cancelled = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [autoAnalysis, stream, analyzeFrame]);

  useEffect(() => () => {
    runningRef.current = false;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    if (lastFrameUrlRef.current) URL.revokeObjectURL(lastFrameUrlRef.current);
  }, []);

  return (
    <section className="live-camera-panel" aria-labelledby="live-camera-title">
      <div className="live-camera-header">
        <div className="live-camera-heading"><span className="live-camera-icon"><Camera size={18} /></span><div><span className="live-camera-kicker">BOUNDED LIVE INFERENCE</span><h3 id="live-camera-title">Live camera detection</h3><p>Camera preview stays on this device. RoadSight sends a reduced JPEG snapshot to the authenticated inference endpoint about every 3 seconds while live analysis is enabled.</p></div></div>
        <span className={`live-camera-state ${stream ? "is-live" : ""}`}><span />{mode === "starting" ? "Starting" : stream ? (autoAnalysis ? "Analyzing" : "Live preview") : mode === "error" ? "Unavailable" : "Stopped"}</span>
      </div>
      {!accessToken && <div className="live-camera-alert"><ShieldCheck size={16} /> Sign in is required before the camera can run detection.</div>}
      <label className="live-camera-confidence">Confidence threshold <strong>{confidence.toFixed(2)}</strong>
        <input aria-label="Live camera confidence threshold" type="range" min="0.05" max="0.95" step="0.05" value={confidence} onChange={(event) => onConfidenceChange(Number(event.target.value))} />
        <span>Lower values show more detections; higher values require greater model confidence.</span>
      </label>
      <div className="live-camera-grid">
        <div className="live-camera-column">
          <div className="live-camera-video-wrap">
            {stream ? <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview" /> : <div className="live-camera-placeholder"><VideoOff size={28} /><strong>Camera is stopped</strong><span>Start the camera to preview the live scene.</span></div>}
            <canvas ref={canvasRef} className="live-camera-canvas" aria-hidden="true" />
          </div>
          {stream && <div role="status" className={`live-gps-badge live-gps-${gps.status}`}>{GPS_LABEL[gps.status]}{gps.fix ? ` · ±${Math.round(gps.fix.accuracyM)} m` : ""}{gps.status !== "ok" && " — detections will be marked location-unverified"}</div>}
          <div className="live-camera-actions">
            {!stream
              ? <button type="button" className="live-camera-primary" onClick={() => void startCamera()} disabled={!accessToken || mode === "starting"}>{mode === "starting" ? <LoaderCircle size={16} className="spin" /> : <Video size={16} />} {mode === "starting" ? "Opening camera…" : "Start camera"}</button>
              : <>
                <button type="button" className="live-camera-primary" onClick={() => setAutoAnalysis((value) => !value)} disabled={busy}>{autoAnalysis ? <CircleStop size={16} /> : <Play size={16} />} {autoAnalysis ? "Pause live analysis" : "Start live analysis"}</button>
                <button type="button" className="live-camera-secondary" onClick={() => void analyzeFrame()} disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Camera size={16} />} Analyze one frame</button>
                <button type="button" className="live-camera-secondary" onClick={stopCamera}><VideoOff size={16} /> Stop camera</button>
              </>}
          </div>
          <p className="live-camera-footnote">No background recording. No audio. No continuous stream upload. You must separately review and consent before saving a captured frame as evidence.</p>
        </div>
        <div className="live-camera-result" aria-live="polite">
          {!result || !lastFrameUrl ? <div className="live-camera-empty"><Camera size={24} /><strong>Analyzed frame appears here</strong><span>Bounding boxes are drawn over the exact reduced frame sent for inference, not over a later moving camera frame.</span></div> : <>
            <div className="live-camera-result-head"><div><span className="live-camera-kicker">LAST ANALYZED FRAME</span><strong>{result.detection_count} detection(s)</strong></div><span>{lastInferenceMs === null ? "—" : `${(lastInferenceMs / 1000).toFixed(2)} s`}</span></div>
            <div className="detection-preview-toolbar"><span>Exact analyzed snapshot</span><button type="button" aria-pressed={showBoundingBoxes} onClick={() => setShowBoundingBoxes((value) => !value)}>{showBoundingBoxes ? "View original only" : "Show detection boxes"}</button></div>
            <div className="live-camera-frame">
              <img src={lastFrameUrl} alt="Last camera frame analyzed by RoadSight" />
              {showBoundingBoxes && <DetectionOverlay width={result.input.width} height={result.input.height} detections={result.detections} />}
            </div>
            {!result.detection_count && <div className="live-camera-no-detections"><CheckCircle2 size={15} /> No target detected above this confidence threshold. This does not prove the road is safe.</div>}
            {lastFrameFile && !autoAnalysis && !busy && <SightingCapturePanel accessToken={accessToken} liveCapture={{ locationVerified: result.capture_location?.status === "verified" }} file={lastFrameFile} result={{ request_id: result.request_id, media_type: "image", sighting_receipt: result.sighting_receipt }} />}
          </>}
        </div>
      </div>
      {error && <div className="live-camera-error"><AlertTriangle size={15} /> {error}</div>}
      {notice && <div className="live-camera-notice"><CheckCircle2 size={15} /> {notice}</div>}
    </section>
  );
}
