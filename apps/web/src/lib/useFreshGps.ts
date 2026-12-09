import { useCallback, useEffect, useRef, useState } from "react";

export const GPS_MAX_AGE_MS = 10_000;
export const GPS_MAX_ACCURACY_M = 30;
export type GpsFix = { latitude: number; longitude: number; accuracyM: number; gpsTimestamp: number };
export type GpsStatus = "idle" | "requesting" | "ok" | "weak" | "stale" | "denied" | "unsupported" | "error";

/** Continuous device GPS. `getFreshFix()` returns a fix only if recent and accurate - never a guess. */
export function useFreshGps() {
  const [status, setStatus] = useState<GpsStatus>("idle");
  const [fix, setFix] = useState<GpsFix | null>(null);
  const watchId = useRef<number | null>(null);
  const fixRef = useRef<GpsFix | null>(null);

  const stop = useCallback(() => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null; fixRef.current = null; setFix(null); setStatus("idle");
  }, []);

  const start = useCallback(() => {
    if (!("geolocation" in navigator)) { setStatus("unsupported"); return; }
    if (watchId.current !== null) return;
    setStatus("requesting");
    watchId.current = navigator.geolocation.watchPosition(
      (p) => {
        const next = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy, gpsTimestamp: p.timestamp };
        fixRef.current = next; setFix(next);
        setStatus(p.coords.accuracy <= GPS_MAX_ACCURACY_M ? "ok" : "weak");
      },
      (e) => setStatus(e.code === e.PERMISSION_DENIED ? "denied" : "error"),
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 15_000 },
    );
  }, []);

  // Mark the fix stale if the browser stops delivering updates.
  useEffect(() => {
    const t = window.setInterval(() => {
      const f = fixRef.current;
      if (f && Date.now() - f.gpsTimestamp > GPS_MAX_AGE_MS) setStatus((s) => (s === "ok" || s === "weak" ? "stale" : s));
    }, 2_000);
    return () => { window.clearInterval(t); if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current); };
  }, []);

  const getFreshFix = useCallback((): GpsFix | null => {
    const f = fixRef.current;
    return f && Date.now() - f.gpsTimestamp <= GPS_MAX_AGE_MS && f.accuracyM <= GPS_MAX_ACCURACY_M ? f : null;
  }, []);

  return { status, fix, start, stop, getFreshFix };
}

export const GPS_LABEL: Record<GpsStatus, string> = {
  idle: "GPS off", requesting: "Getting GPS fix…", ok: "GPS ready", weak: "GPS accuracy too low",
  stale: "GPS signal lost", denied: "Location permission denied", unsupported: "Location not supported", error: "GPS unavailable",
};
