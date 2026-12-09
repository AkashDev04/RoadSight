import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { FileVideo, ImagePlus, LoaderCircle, ScanSearch, UploadCloud } from "lucide-react";
import DetectionOverlay, { type OverlayDetection } from "../components/DetectionOverlay";
import SaveSightingForm from "./SaveSightingForm";
import "../styles/upload.css";

type Frame = { timestamp_seconds: number; detections: OverlayDetection[] };
type Result = { request_id: string; sighting_receipt?: string; media_type: "image" | "video"; inference_ms?: number; detection_count: number; max_confidence: number | null; by_class?: Record<string, number>; detections?: OverlayDetection[]; frame_results?: Frame[]; input: { width?: number; height?: number; duration_seconds?: number }; model?: { device?: string | null }; sampling?: { sampled_frames: number } };
const LIMIT = { image: 20, video: 100 }; const ACCEPT = { image: "image/jpeg,image/png,image/webp", video: "video/mp4,video/quicktime,video/webm" };
const fmt = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

export default function UploadReport({ accessToken }: { accessToken: string }) {
  const [kind, setKind] = useState<"image" | "video">("image");
  const [file, setFile] = useState<File | null>(null); const [url, setUrl] = useState<string | null>(null);
  const [conf, setConf] = useState(0.25); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [result, setResult] = useState<Result | null>(null);
  const [drag, setDrag] = useState(false); const [vt, setVt] = useState(0); const video = useRef<HTMLVideoElement>(null);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);

  const pick = (f: File | null) => {
    setResult(null); setError(""); if (url) URL.revokeObjectURL(url);
    if (!f) { setFile(null); setUrl(null); return; }
    if (!f.type.startsWith(`${kind}/`)) { setError(`Choose a ${kind} file.`); return; }
    if (f.size === 0) { setError("The selected file is empty."); return; }
    if (f.size > LIMIT[kind] * 1024 * 1024) { setError(`This file is too large. The ${kind} limit is ${LIMIT[kind]} MB.`); return; }
    setFile(f); setUrl(URL.createObjectURL(f));
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files[0] ?? null); };
  const run = async () => {
    if (!file) return; setBusy(true); setError(""); setResult(null);
    try {
      const body = new FormData(); body.append("file", file, file.name);
      const r = await fetch(`/api/v1/detections/${kind}?confidence=${conf.toFixed(2)}`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body });
      const p = (await r.json().catch(() => ({}))) as Result & { message?: string; error?: string; detail?: { message?: string } | string };
      if (!r.ok) throw new Error(typeof p.detail === "string" ? p.detail : p.detail?.message ?? p.message ?? p.error ?? `Analysis failed (HTTP ${r.status}).`);
      setResult(p);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not analyse this file."); } finally { setBusy(false); }
  };
  const frame = useMemo(() => result?.frame_results?.reduce<Frame | null>((c, f) => (!c || Math.abs(f.timestamp_seconds - vt) < Math.abs(c.timestamp_seconds - vt) ? f : c), null) ?? null, [result, vt]);
  const showFrame = frame && Math.abs(frame.timestamp_seconds - vt) <= 0.18;
  const n = result?.detection_count ?? 0;

  return (
    <div className="up">
      <div className="up-main">
        <div className="rs-seg" role="tablist" aria-label="Media type">
          {(["image", "video"] as const).map((k) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => { setKind(k); pick(null); }}>{k === "image" ? <ImagePlus size={16} /> : <FileVideo size={16} />}&nbsp;{k === "image" ? "Photo" : "Video"}</button>)}
        </div>
        {!file ? (
          <label className="up-drop" data-drag={drag} onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={drop}>
            <input type="file" accept={ACCEPT[kind]} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
            <span className="ic"><UploadCloud size={26} aria-hidden="true" /></span>
            <b>Drop a {kind} here or browse</b><small>{kind === "image" ? "JPG, PNG or WebP" : "MP4, MOV or WebM"} · up to {LIMIT[kind]} MB</small>
          </label>
        ) : (
          <div className="up-preview">
            {kind === "image" ? (
              <div className="up-frame" style={result?.input.width ? { aspectRatio: `${result.input.width} / ${result.input.height}` } : undefined}><img src={url!} alt="Selected photo" />
                {result?.detections && result.input.width && result.input.height && <div className="up-over"><DetectionOverlay width={result.input.width} height={result.input.height} detections={result.detections} /></div>}</div>
            ) : (
              <div className="up-frame"><video ref={video} src={url!} controls preload="metadata" onTimeUpdate={(e) => setVt(e.currentTarget.currentTime)} aria-label="Selected video" />
                {showFrame && result?.input && <div className="up-over"><DetectionOverlay width={video.current?.videoWidth || 1280} height={video.current?.videoHeight || 720} detections={frame!.detections} /></div>}</div>)}
            <div className="up-bar"><span className="up-name">{file.name}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => pick(null)}>Choose another</button></div>
          </div>)}
        <label className="field">Minimum confidence: <b>{Math.round(conf * 100)}%</b>
          <input type="range" min={0.05} max={0.95} step={0.05} value={conf} onChange={(e) => setConf(Number(e.target.value))} />
          <small>Lower finds more candidates and more false alarms.</small></label>
        {error && <p className="wf-err" role="alert" style={{ margin: 0, padding: "10px 14px", borderRadius: 12 }}>{error}</p>}
        <button type="button" className="btn btn-primary" onClick={() => void run()} disabled={!file || busy}>{busy ? <><LoaderCircle size={18} className="spin" /> Analysing{kind === "video" ? " (can take a minute)" : ""}…</> : <><ScanSearch size={18} /> Run detection</>}</button>
      </div>

      <div className="up-side">
        {!result ? <div className="empty"><div className="ic"><ScanSearch size={24} /></div><b>Results appear here</b><p>Choose a file and run detection. Nothing is stored until you choose to save it.</p></div> : (
          <>
            <section className="wf-card" aria-label="Detection result"><h3>{n === 0 ? "No pothole candidates found" : `${n} pothole candidate${n > 1 ? "s" : ""}`}</h3>
              <p className="wf-note">{result.max_confidence != null ? `Top confidence ${Math.round(result.max_confidence * 100)}%` : "No detections"}{result.inference_ms ? ` · ${Math.round(result.inference_ms)} ms` : ""}{result.model?.device ? ` · ${result.model.device}` : ""}{result.sampling ? ` · ${result.sampling.sampled_frames} frames sampled` : ""}</p>
              {result.detections && result.detections.length > 0 && <ul className="up-list">{result.detections.map((d, i) => <li key={i}><span>{d.class_name}</span><b>{Math.round(d.confidence * 100)}%</b></li>)}</ul>}
              {result.frame_results && <ul className="up-list">{result.frame_results.filter((f) => f.detections.length > 0).slice(0, 12).map((f, i) => <li key={i}><button type="button" onClick={() => { if (video.current) { video.current.currentTime = f.timestamp_seconds; void video.current.pause(); } }}>{fmt(f.timestamp_seconds)}</button><span>{f.detections.length} candidate{f.detections.length > 1 ? "s" : ""}</span></li>)}</ul>}
              <p className="wf-note">AI findings are candidates. Severity and repairs are decided by authorities after review. No detection does not prove a road is safe.</p></section>
            <section className="wf-card"><SaveSightingForm accessToken={accessToken} file={file} result={result} /></section>
          </>)}
      </div>
    </div>
  );
}
