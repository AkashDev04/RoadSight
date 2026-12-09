import { useCallback, useEffect, useRef, useState } from "react";
import { bearingDeg, haversineM, type LngLat } from "./geo";

export type Pos = { lng: number; lat: number; accuracyM: number; heading: number | null; speedMps: number | null; timestamp: number };
export type PosStatus = "idle" | "requesting" | "ok" | "stale" | "denied" | "unsupported" | "error";
export const STALE_MS = 10_000;

/** Continuous position with heading. Heading prefers the device value while moving, else derives it from movement. */
export function usePosition() {
  const [pos, setPos] = useState<Pos | null>(null);
  const [status, setStatus] = useState<PosStatus>("idle");
  const watch = useRef<number | null>(null);
  const last = useRef<{ p: LngLat; heading: number | null } | null>(null);
  const posRef = useRef<Pos | null>(null);

  const stop = useCallback(() => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; setStatus("idle"); }, []);
  const start = useCallback(() => {
    if (!("geolocation" in navigator)) { setStatus("unsupported"); return; }
    if (watch.current !== null) return;
    setStatus("requesting");
    watch.current = navigator.geolocation.watchPosition((g) => {
      const here: LngLat = [g.coords.longitude, g.coords.latitude];
      let heading = Number.isFinite(g.coords.heading ?? NaN) && (g.coords.speed ?? 0) > 1 ? g.coords.heading : null;
      const prev = last.current;
      if (heading === null && prev && haversineM(prev.p, here) > 8) heading = bearingDeg(prev.p, here);
      if (heading === null) heading = prev?.heading ?? null;
      if (!prev || haversineM(prev.p, here) > 8) last.current = { p: here, heading };
      const next: Pos = { lng: here[0], lat: here[1], accuracyM: g.coords.accuracy, heading, speedMps: Number.isFinite(g.coords.speed ?? NaN) ? g.coords.speed : null, timestamp: g.timestamp };
      posRef.current = next; setPos(next); setStatus("ok");
    }, (e) => setStatus(e.code === e.PERMISSION_DENIED ? "denied" : "error"), { enableHighAccuracy: true, maximumAge: 1000, timeout: 20_000 });
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => { const p = posRef.current; if (p && Date.now() - p.timestamp > STALE_MS) setStatus((s) => (s === "ok" ? "stale" : s)); }, 2000);
    return () => { window.clearInterval(t); if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); };
  }, []);
  return { pos, status, start, stop };
}
