import { useCallback, useEffect, useRef, useState } from "react";
import type { OverlayDetection } from "../components/DetectionOverlay";
import { useFreshGps } from "../lib/useFreshGps";

export const FRAME_MAX_W = 1280, FRAME_MAX_H = 720, FRAME_QUALITY = 0.88, LOOP_GAP_MS = 3000;
export type CaptureResult = {
  request_id: string; sighting_receipt?: string; media_type: "image"; inference_ms: number; detection_count: number;
  detections: OverlayDetection[]; max_confidence: number | null; input: { width: number; height: number };
  model: { device?: string | null }; capture_location?: { status: "verified" | "unverified"; reason?: string };
};
export type Phase = "idle" | "starting" | "live" | "error";

const msg = (p: unknown, f: string) => { const v = p as { detail?: { message?: string } | string; message?: string; error?: string } | null; return typeof v?.detail === "string" ? v.detail : v?.detail?.message ?? v?.message ?? v?.error ?? f; };

export function useLiveCapture(accessToken: string, confidence: number, onResult?: (file: File, result: CaptureResult) => void) {
  const onResultRef = useRef(onResult); onResultRef.current = onResult;
  const gps = useFreshGps();
  const { start: gpsStart, stop: gpsStop, getFreshFix } = gps; // stable callbacks; `gps` itself changes every render
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const inFlight = useRef(false);
  const tokenRef = useRef(accessToken); tokenRef.current = accessToken;
  const confRef = useRef(confidence); confRef.current = confidence;
  const urlRef = useRef<string | null>(null);
  const backoffUntil = useRef(0);

  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [result, setResult] = useState<CaptureResult | null>(null);
  const [resultAt, setResultAt] = useState(0);
  const [frame, setFrame] = useState<{ file: File; url: string } | null>(null);
  const [frozen, setFrozen] = useState(false);

  const setFrameUrl = (file: File | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = file ? URL.createObjectURL(file) : null;
    setFrame(file && urlRef.current ? { file, url: urlRef.current } : null);
  };

  const stop = useCallback(() => {
    gpsStop(); setAuto(false); setFrozen(false);
    streamRef.current?.getTracks().forEach((t) => t.stop()); streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    void wakeRef.current?.release().catch(() => undefined); wakeRef.current = null;
    setPhase("idle");
  }, [gpsStop, gpsStart, getFreshFix]);

  const start = useCallback(async () => {
    setError(""); setResult(null); setFrameUrl(null); setFrozen(false);
    if (!navigator.mediaDevices?.getUserMedia) { setPhase("error"); setError("This browser cannot open the camera here. Use HTTPS (or localhost) and a current browser, or upload a photo instead."); return; }
    setPhase("starting"); gpsStart(); // location permission is requested together with the camera
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      streamRef.current = s;
      if (videoRef.current) { videoRef.current.srcObject = s; await videoRef.current.play().catch(() => undefined); }
      setPhase("live");
      try { wakeRef.current = await (navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen") ?? null; } catch { /* optional */ }
    } catch (e) {
      gpsStop(); setPhase("error");
      const n = e instanceof DOMException ? e.name : "";
      setError(n === "NotAllowedError" ? "Camera permission was denied. Allow camera access for this site, then try again." : n === "NotFoundError" ? "No camera was found on this device." : n === "NotReadableError" ? "The camera is in use by another app. Close it and try again." : "Could not start the camera.");
    }
  }, [gpsStop, gpsStart, getFreshFix]);

  const analyze = useCallback(async () => {
    const video = videoRef.current;
    if (inFlight.current || !streamRef.current || !video || video.videoWidth < 1 || Date.now() < backoffUntil.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try {
      const k = Math.min(1, FRAME_MAX_W / video.videoWidth, FRAME_MAX_H / video.videoHeight);
      const c = document.createElement("canvas"); c.width = Math.round(video.videoWidth * k); c.height = Math.round(video.videoHeight * k);
      c.getContext("2d")!.drawImage(video, 0, 0, c.width, c.height);
      const capturedAt = Date.now(); const fix = getFreshFix(); // GPS freshness is judged at the moment of capture
      const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error("Could not encode the frame.")), "image/jpeg", FRAME_QUALITY));
      const file = new File([blob], `roadsight-${new Date(capturedAt).toISOString().replace(/[:.]/g, "-")}.jpg`, { type: "image/jpeg" });
      const form = new FormData(); form.append("file", file, file.name);
      const headers: Record<string, string> = { Authorization: `Bearer ${tokenRef.current}` };
      if (fix) Object.assign(headers, { "X-Capture-Lat": String(fix.latitude), "X-Capture-Lng": String(fix.longitude), "X-Capture-Accuracy-M": String(fix.accuracyM), "X-Capture-Gps-Ts": String(fix.gpsTimestamp), "X-Capture-Ts": String(capturedAt) });
      else headers["X-Capture-Ts"] = String(capturedAt);
      const r = await fetch(`/api/v1/detections/camera-frame?confidence=${confRef.current.toFixed(2)}`, { method: "POST", headers, body: form, cache: "no-store" });
      const body = await r.json().catch(() => ({}));
      if (r.status === 429) { backoffUntil.current = Date.now() + 15_000; throw new Error("Too many frames sent. Pausing for 15 seconds."); }
      if (!r.ok) throw new Error(msg(body, `Detection failed (HTTP ${r.status}).`));
      if (body.media_type !== "image" || !Array.isArray(body.detections)) throw new Error("The detection service returned an unexpected response.");
      setFrameUrl(file); setResult(body as CaptureResult); setResultAt(Date.now()); onResultRef.current?.(file, body as CaptureResult);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not analyze the frame."); }
    finally { inFlight.current = false; setBusy(false); }
  }, [gpsStop, gpsStart, getFreshFix]);

  useEffect(() => {
    if (!auto || phase !== "live" || frozen) return;
    let dead = false; let t = 0;
    const loop = async () => { if (dead) return; await analyze(); if (!dead) t = window.setTimeout(() => void loop(), LOOP_GAP_MS); };
    void loop();
    return () => { dead = true; window.clearTimeout(t); };
  }, [auto, phase, frozen, analyze]);

  useEffect(() => () => { streamRef.current?.getTracks().forEach((t) => t.stop()); void wakeRef.current?.release().catch(() => undefined); if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const freeze = useCallback(() => { setAuto(false); setFrozen(true); }, []);
  const resume = useCallback(() => setFrozen(false), []);
  return { gps, videoRef, phase, error, busy, auto, setAuto, result, resultAt, frame, frozen, start, stop, analyze, freeze, resume };
}
