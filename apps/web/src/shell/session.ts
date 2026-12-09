import { useEffect, useRef } from "react";
import type { RoadSightSession } from "../components/AuthPanel";

export type LiveSession = RoadSightSession & { issuedAt: number };
export type RefreshResult = { kind: "ok"; session: LiveSession } | { kind: "expired" } | { kind: "offline" };

const REFRESH_AFTER_MS = 12 * 60 * 1000; // access tokens last 15 min
const RETRY_MS = 20 * 1000;
let inflight: Promise<RefreshResult> | null = null;

/** Single-flight: the API rotates the refresh cookie, so concurrent calls would look like token reuse. */
export function refreshSession(): Promise<RefreshResult> {
  inflight ??= (async (): Promise<RefreshResult> => {
    try {
      const r = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" });
      if (r.status === 401 || r.status === 403) return { kind: "expired" };
      const body = await r.json().catch(() => ({}));
      if (!r.ok || !body.user || !body.accessToken) return { kind: "offline" };
      return { kind: "ok", session: { user: body.user, accessToken: body.accessToken, issuedAt: Date.now() } };
    } catch { return { kind: "offline" }; }
    finally { inflight = null; }
  })();
  return inflight;
}

export async function signOut(): Promise<void> {
  try { await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" }); } catch { /* cookie may already be gone */ }
}

/** Keeps the access token fresh; reports expiry and connectivity. */
export function useSessionKeeper(session: LiveSession | null, update: (s: LiveSession) => void, onExpired: () => void, onOffline: (offline: boolean) => void) {
  const ref = useRef({ session, update, onExpired, onOffline });
  ref.current = { session, update, onExpired, onOffline };
  const signedIn = session !== null;

  useEffect(() => {
    if (!signedIn) return;
    let timer = 0;
    const run = async () => {
      const result = await refreshSession();
      if (result.kind === "ok") { ref.current.onOffline(false); ref.current.update(result.session); schedule(REFRESH_AFTER_MS); }
      else if (result.kind === "expired") ref.current.onExpired();
      else { ref.current.onOffline(true); schedule(RETRY_MS); }
    };
    const schedule = (ms: number) => { window.clearTimeout(timer); timer = window.setTimeout(() => void run(), ms); };
    const wake = () => {
      if (document.visibilityState === "hidden") return;
      const s = ref.current.session; // timers pause in background tabs and on sleeping phones
      if (s && Date.now() - s.issuedAt > REFRESH_AFTER_MS - 60_000) void run();
    };
    schedule(Math.max(0, REFRESH_AFTER_MS - (Date.now() - (ref.current.session?.issuedAt ?? Date.now()))));
    document.addEventListener("visibilitychange", wake); window.addEventListener("online", wake);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", wake); window.removeEventListener("online", wake); };
  }, [signedIn]);
}
