import { FormEvent, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, Camera, CheckCircle2, Cpu, FileVideo2, ImagePlus, LoaderCircle, ScanSearch, ShieldCheck, UploadCloud } from "lucide-react";
import SightingCapturePanel from "./SightingCapturePanel";
import LiveCameraPanel from "./LiveCameraPanel";
import DetectionOverlay from "./DetectionOverlay";

type MediaKind = "image" | "video";
type Detection = {
  class_id: number;
  class_name: string;
  confidence: number;
  bbox_xyxy: { x1: number; y1: number; x2: number; y2: number };
  severity_hint?: string;
  severity_hint_source?: string;
};
type ImageResult = {
  request_id: string;
  sighting_receipt?: string;
  status: string;
  media_type: "image";
  filename: string;
  model: { checkpoint_name?: string | null; task?: string | null; device?: string | null };
  input: { width: number; height: number; size_bytes: number };
  inference_ms: number;
  detection_count: number;
  by_class: Record<string, number>;
  by_severity_hint: Record<string, number>;
  max_confidence: number | null;
  detections: Detection[];
  interpretation: string;
  note: string;
};
type VideoFrame = {
  timestamp_seconds: number;
  width: number;
  height: number;
  detection_count: number;
  detections: Detection[];
};
type VideoResult = {
  request_id: string;
  sighting_receipt?: string;
  status: string;
  media_type: "video";
  filename: string;
  model: { checkpoint_name?: string | null; task?: string | null; device?: string | null };
  input: { duration_seconds: number; fps: number; frame_count: number; size_bytes: number };
  sampling: { configured_interval_seconds: number; effective_interval_seconds: number; sampled_frames: number; max_frames: number };
  inference_ms: number;
  detection_count: number;
  by_class: Record<string, number>;
  by_severity_hint: Record<string, number>;
  max_confidence: number | null;
  frame_results: VideoFrame[];
  interpretation: string;
  note: string;
};
type ApiFailure = { detail?: { message?: string; error?: string } | string; message?: string; error?: string };

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}

export default function DetectionPanel({ accessToken }: { accessToken: string | null }) {
  const [kind, setKind] = useState<MediaKind>("image");
  const [cameraMode, setCameraMode] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [videoTime, setVideoTime] = useState(0);
  const [showBoundingBoxes, setShowBoundingBoxes] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [confidence, setConfidence] = useState(0.25);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<ImageResult | VideoResult | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setResult(null);
    setError("");
    setNotice("");
  }, [accessToken]);

  useEffect(() => {
    if (!file) { setPreviewUrl(null); return; }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const maxBytes = kind === "image" ? 20 * 1024 * 1024 : 100 * 1024 * 1024;
  const acceptedFiles = kind === "image"
    ? ".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
    : ".mp4,.mov,.avi,.mkv,.webm,video/mp4,video/quicktime,video/x-msvideo,video/x-matroska,video/webm";

  const summaryEntries = useMemo(() => result ? Object.entries(result.by_class ?? {}) : [], [result]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(""); setNotice(""); setResult(null);
    if (!accessToken) { setError("Sign in first to use protected detection endpoints."); return; }
    if (!file) { setError("Choose a file to analyze."); return; }
    if (file.size === 0) { setError("The selected file is empty."); return; }
    if (file.size > maxBytes) { setError(`This file is too large. The ${kind} limit is ${kind === "image" ? "20 MB" : "100 MB"}.`); return; }
    setBusy(true);
    try {
      const body = new FormData();
      body.append("file", file, file.name);
      const response = await fetch(`/api/v1/detections/${kind}?confidence=${confidence.toFixed(2)}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body,
      });
      const payload = await response.json().catch(() => ({})) as ImageResult | VideoResult | ApiFailure;
      if (!response.ok) {
        const failure = payload as ApiFailure;
        const detail = typeof failure.detail === "string" ? failure.detail : failure.detail?.message;
        throw new Error(detail ?? failure.message ?? failure.error ?? `Analysis failed with HTTP ${response.status}.`);
      }
      setResult(payload as ImageResult | VideoResult);
      setNotice("Analysis complete. Media remains temporary unless you explicitly choose “Save sighting and evidence” below.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete this analysis.");
    } finally {
      setBusy(false);
    }
  };

  const detectionsForImage = result?.media_type === "image" ? result.detections : [];
  const videoFrame = result?.media_type === "video"
    ? result.frame_results.reduce<VideoFrame | null>((closest, frame) => {
        if (!closest) return frame;
        return Math.abs(frame.timestamp_seconds - videoTime) < Math.abs(closest.timestamp_seconds - videoTime) ? frame : closest;
      }, null)
    : null;
  const showVideoOverlay = Boolean(result?.media_type === "video" && videoFrame
    && Math.abs(videoFrame.timestamp_seconds - videoTime) <= 0.18);

  return <section className="detection-panel" id="detection">
    <div className="detection-heading-row">
      <div className="detection-heading">
        <div className="detection-icon"><ScanSearch size={20} /></div>
        <div><div className="detection-kicker">MODULE 03 · LIVE INFERENCE</div><h2>Detect road hazards</h2>
          <p>Run the configured YOLO checkpoint on a photo or sampled video. Results are evidence for review, not an official incident or safety rating.</p></div>
      </div>
      <div className="detection-size-note"><ShieldCheck size={14} /><span>Analyze first<br />Save evidence explicitly</span></div>
    </div>

    {!accessToken && <div className="detection-signin"><ShieldCheck size={17} /><span><strong>Sign in required.</strong> Create a citizen account or sign in above to run a detection request.</span></div>}

    {cameraMode ? <LiveCameraPanel accessToken={accessToken} confidence={confidence} onConfidenceChange={setConfidence} /> : <div className="detection-content">
      <form className="detection-form" onSubmit={submit}>
        <div className="detection-mode-switch" role="tablist" aria-label="Media type">
          <button type="button" role="tab" aria-selected={!cameraMode && kind === "image"} className={!cameraMode && kind === "image" ? "selected" : ""} onClick={() => { setCameraMode(false); setKind("image"); setFile(null); setResult(null); setError(""); setVideoTime(0); }}><ImagePlus size={15} /> Image</button>
          <button type="button" role="tab" aria-selected={!cameraMode && kind === "video"} className={!cameraMode && kind === "video" ? "selected" : ""} onClick={() => { setCameraMode(false); setKind("video"); setFile(null); setResult(null); setError(""); setVideoTime(0); }}><FileVideo2 size={15} /> Video</button>
          <button type="button" role="tab" aria-selected={cameraMode} className={cameraMode ? "selected" : ""} onClick={() => { setCameraMode(true); setFile(null); setResult(null); setError(""); setVideoTime(0); }}><Camera size={15} /> Camera</button>
        </div>
        <label className="detection-dropzone">
          <input type="file" accept={acceptedFiles} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setResult(null); setError(""); }} />
          <span className="detection-drop-icon"><UploadCloud size={22} /></span>
          <strong>{file ? file.name : `Choose a road ${kind}`}</strong>
          <span>{file ? `${formatSize(file.size)} · ${file.type || "File type will be verified by the service"}` : kind === "image" ? "JPG, PNG or WEBP · up to 20 MB" : "MP4, MOV, AVI, MKV or WEBM · up to 100 MB · maximum 120 sec"}</span>
          <em>Click to browse your device</em>
        </label>
        <div className="detection-threshold"><div><label htmlFor="confidence-threshold">Confidence threshold</label><strong>{confidence.toFixed(2)}</strong></div>
          <input id="confidence-threshold" type="range" min="0.05" max="0.95" step="0.05" value={confidence} onChange={(event) => setConfidence(Number(event.target.value))} />
          <div className="threshold-scale"><span>More detections · 0.05</span><span>Fewer detections · 0.95</span></div>
        </div>
        <button className="detection-run" type="submit" disabled={!accessToken || !file || busy}>
          {busy ? <><LoaderCircle size={16} className="spin" /> Analyzing media…</> : <><ScanSearch size={16} /> Run detection</>}
        </button>
        {error && <div className="detection-alert error"><AlertTriangle size={15} /><span>{error}</span></div>}
        {notice && <div className="detection-alert success"><CheckCircle2 size={15} /><span>{notice}</span></div>}
      </form>

      <div className="detection-results" aria-live="polite">
        {!result && <div className="detection-empty"><div><Cpu size={23} /></div><strong>{busy ? "Model is analyzing" : "Results appear here"}</strong><span>{busy ? "Video processing time depends on clip length, model size and available hardware." : "The service returns class labels, confidence scores and image coordinates."}</span></div>}
        {result && <>
          <div className="results-topline"><div><span className="result-status-dot" /><span>{result.status === "detections_found" ? "TARGETS DETECTED" : "NO TARGETS ABOVE THRESHOLD"}</span></div><span className="result-request">ID {result.request_id.slice(0, 8)}</span></div>
          <div className="results-metrics">
            <div><span>DETECTIONS</span><strong>{result.detection_count}</strong></div>
            <div><span>INFERENCE</span><strong>{(result.inference_ms / 1000).toFixed(2)} s</strong></div>
            <div><span>MAX CONF.</span><strong>{result.max_confidence === null ? "—" : `${Math.round(result.max_confidence * 100)}%`}</strong></div>
          </div>
          <div className="result-file-line"><span>{result.filename}</span><span>{result.model.device ?? "device n/a"}</span></div>
          {result.media_type === "image" && <div className="result-dimensions">Image size: {result.input.width} × {result.input.height} px</div>}
          {result.media_type === "image" && previewUrl && <>
            <div className="detection-preview-toolbar"><span>Original image preview</span><button type="button" aria-pressed={showBoundingBoxes} onClick={() => setShowBoundingBoxes((value) => !value)}>{showBoundingBoxes ? "View original only" : "Show detection boxes"}</button></div>
            <div className="uploaded-preview" aria-label={showBoundingBoxes ? "Image with detection overlays" : "Original image without overlays"}>
              <img src={previewUrl} alt="Original uploaded road image" />
              {showBoundingBoxes && <DetectionOverlay width={result.input.width} height={result.input.height} detections={result.detections} />}
            </div>
          </>}
          {result.media_type === "video" && <div className="result-dimensions">Duration {result.input.duration_seconds.toFixed(1)} s · {result.sampling.sampled_frames} sampled frames · every ~{result.sampling.effective_interval_seconds.toFixed(1)} s</div>}
          {result.media_type === "video" && previewUrl && <div className="uploaded-video-preview">
            <div className="detection-preview-toolbar"><span>Original video · sampled frame overlays</span><button type="button" aria-pressed={showBoundingBoxes} onClick={() => setShowBoundingBoxes((value) => !value)}>{showBoundingBoxes ? "Hide detection boxes" : "Show detection boxes"}</button></div>
            <div className="uploaded-video-stage" style={{ aspectRatio: videoFrame ? `${videoFrame.width} / ${videoFrame.height}` : "16 / 9" }}>
              <video src={previewUrl} controls preload="metadata" onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)} aria-label="Original uploaded video with sampled detection overlays" />
              {showBoundingBoxes && videoFrame && showVideoOverlay && <DetectionOverlay width={videoFrame.width} height={videoFrame.height} detections={videoFrame.detections} />}
            </div>
            <p>{showBoundingBoxes && showVideoOverlay && videoFrame ? `Showing boxes for sampled frame at ${formatTime(videoFrame.timestamp_seconds)}.` : "Overlays appear only near a processed sample timestamp; other video frames were not analyzed."}</p>
          </div>}
          {summaryEntries.length > 0 && <div className="class-summary">{summaryEntries.map(([name, count]) => <span key={name}><strong>{name}</strong><em>{count}</em></span>)}</div>}
          {result.media_type === "image" && <div className="detection-list">
            {detectionsForImage.map((detection, index) => <div className="detection-row" key={`${detection.class_id}-${index}`}>
              <div className="detection-row-main"><span className="detection-index">{String(index + 1).padStart(2, "0")}</span><div><strong>{detection.class_name}</strong><small>{detection.severity_hint && detection.severity_hint !== "unknown" ? `Taxonomy hint: ${detection.severity_hint}` : "Severity not calibrated"}</small></div><b>{Math.round(detection.confidence * 100)}%</b></div>
              <div className="detection-coordinates">x1 {detection.bbox_xyxy.x1} · y1 {detection.bbox_xyxy.y1} · x2 {detection.bbox_xyxy.x2} · y2 {detection.bbox_xyxy.y2}</div>
            </div>)}
            {!detectionsForImage.length && <div className="no-detections">No detections were returned above this confidence threshold.</div>}
          </div>}
          {result.media_type === "video" && <div className="frame-results">
            {result.frame_results.map((frame, index) => <div className="frame-result" key={`${frame.timestamp_seconds}-${index}`}><div><strong>{formatTime(frame.timestamp_seconds)}</strong><span>{frame.detection_count} detection{frame.detection_count === 1 ? "" : "s"}</span></div><div>{frame.detections.slice(0, 3).map((detection, detIndex) => <span key={`${detection.class_name}-${detIndex}`}>{detection.class_name} {Math.round(detection.confidence * 100)}%</span>)}{frame.detections.length > 3 && <span>+{frame.detections.length - 3} more</span>}</div></div>)}
          </div>}
          <div className="result-interpretation"><Activity size={14} /><span>{result.interpretation}</span></div>
          <div className="result-footnote">{result.note}</div>
          {accessToken && file && <SightingCapturePanel accessToken={accessToken} file={file} result={result} />}
        </>}
      </div>
    </div>}
  </section>;
}
