import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptureResult } from "./useLiveCapture";
import { shouldAutoSave, type SavedMark, type SkipReason } from "./autosave";

export type RecState = "saving" | "saved" | "failed";
export type Rec = { id: string; at: number; lat: number; lng: number; confidence: number; state: RecState; message?: string };
const MAX_PENDING = 20, RETRY_DELAYS = [3000, 8000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Saves detected frames automatically, one at a time, with the validated live GPS location.
 * Storing evidence needs explicit consent (the same consent the manual save requires).
 * Receipts expire after 30 minutes, so failed saves can be retried only for a limited time.
 */
export function useAutoSave(accessToken: string) {
  const tokenRef = useRef(accessToken); tokenRef.current = accessToken;
  const [enabled, setEnabled] = useState(false);
  const [consent, setConsent] = useState(false);
  const [minConfidence, setMinConfidence] = useState(0.35);
  const [records, setRecords] = useState<Rec[]>([]);
  const [skipped, setSkipped] = useState<Record<SkipReason, number>>({ no_detection: 0, low_confidence: 0, no_gps: 0, no_receipt: 0, duplicate: 0, rate_limited: 0 });
  const recent = useRef<SavedMark[]>([]);
  const payloads = useRef(new Map<string, { file: File; receipt: string }>());
  const chain = useRef<Promise<void>>(Promise.resolve());
  const alive = useRef(true);
  const cfg = useRef({ enabled, consent, minConfidence }); cfg.current = { enabled, consent, minConfidence };
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const patch = useCallback((id: string, p: Partial<Rec>) => { if (alive.current) setRecords((all) => all.map((r) => (r.id === id ? { ...r, ...p } : r))); }, []);

  const send = useCallback(async (id: string) => {
    const item = payloads.current.get(id); if (!item) return;
    for (let attempt = 0; ; attempt++) {
      try {
        const body = new FormData();
        body.append("file", item.file, item.file.name); body.append("receipt", item.receipt);
        body.append("locationMode", "live_camera"); body.append("consentToStoreMedia", "true");
        const r = await fetch("/api/v1/sightings/image", { method: "POST", headers: { Authorization: `Bearer ${tokenRef.current}` }, body, cache: "no-store" });
        if (r.ok) { payloads.current.delete(id); patch(id, { state: "saved", message: undefined }); return; }
        const j = (await r.json().catch(() => ({}))) as { message?: string };
        if (r.status < 500 && r.status !== 429) { patch(id, { state: "failed", message: j.message ?? `Rejected (HTTP ${r.status}).` }); return; }
        throw new Error(j.message ?? `Server error (HTTP ${r.status}).`);
      } catch (e) {
        if (attempt >= RETRY_DELAYS.length) { patch(id, { state: "failed", message: e instanceof Error ? e.message : "Network problem." }); return; }
        await sleep(RETRY_DELAYS[attempt]);
      }
    }
  }, [patch]);

  const enqueue = useCallback((id: string) => { chain.current = chain.current.then(() => send(id)); }, [send]);

  /** Call with every analyzed live frame. */
  const offer = useCallback((file: File, result: CaptureResult) => {
    const c = cfg.current; if (!c.enabled || !c.consent || result.detection_count < 1) return;
    const loc = result.capture_location;
    const withLoc = loc && loc.status === "verified" ? (loc as unknown as { latitude: number; longitude: number }) : null;
    const now = Date.now();
    const pending = [...payloads.current.keys()].length;
    const verdict = pending >= MAX_PENDING
      ? ({ ok: false, reason: "rate_limited" } as const)
      : shouldAutoSave({ detectionCount: result.detection_count, maxConfidence: result.max_confidence, hasReceipt: !!result.sighting_receipt, location: withLoc ? { lat: withLoc.latitude, lng: withLoc.longitude } : null, now }, c.minConfidence, recent.current);
    if (!verdict.ok) { setSkipped((s) => ({ ...s, [verdict.reason]: s[verdict.reason] + 1 })); return; }
    const id = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    recent.current = [...recent.current.filter((m) => now - m.at < 60_000), { lat: withLoc!.latitude, lng: withLoc!.longitude, at: now }];
    payloads.current.set(id, { file, receipt: result.sighting_receipt! });
    setRecords((all) => [{ id, at: now, lat: withLoc!.latitude, lng: withLoc!.longitude, confidence: result.max_confidence ?? 0, state: "saving" as RecState }, ...all].slice(0, 200));
    enqueue(id);
  }, [enqueue]);

  const retryFailed = useCallback(() => {
    setRecords((all) => all.map((r) => (r.state === "failed" && payloads.current.has(r.id) ? { ...r, state: "saving" as RecState, message: undefined } : r)));
    records.filter((r) => r.state === "failed" && payloads.current.has(r.id)).forEach((r) => enqueue(r.id));
  }, [records, enqueue]);

  const counts = { saved: records.filter((r) => r.state === "saved").length, saving: records.filter((r) => r.state === "saving").length, failed: records.filter((r) => r.state === "failed").length, skippedNoGps: skipped.no_gps };
  const reset = useCallback(() => { setRecords([]); recent.current = []; payloads.current.clear(); setSkipped({ no_detection: 0, low_confidence: 0, no_gps: 0, no_receipt: 0, duplicate: 0, rate_limited: 0 }); }, []);
  return { enabled, setEnabled, consent, setConsent, minConfidence, setMinConfidence, records, counts, skipped, offer, retryFailed, reset, active: enabled && consent };
}
