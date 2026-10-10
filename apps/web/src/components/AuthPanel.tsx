import { FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";

type User = {
  id: string;
  email: string;
  displayName: string;
  role: "citizen" | "authority" | "contractor" | "platform_admin";
  organizationId: string | null;
  organizationName: string | null;
};
type AuthPayload = { user?: User; accessToken?: string; message?: string; error?: string };
type Mode = "login" | "register";

export type RoadSightSession = { user: User; accessToken: string };
type AuthPanelProps = { onSessionChange?: (session: RoadSightSession | null) => void };

export default function AuthPanel({ onSessionChange }: AuthPanelProps = {}) {
  const [mode, setMode] = useState<Mode>("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(true);
  const [message, setMessage] = useState("");
  const [messageError, setMessageError] = useState(false);

  const acceptSession = useCallback((payload: AuthPayload) => {
    if (!payload.user || !payload.accessToken) throw new Error("The API returned an incomplete session response.");
    setUser(payload.user);
    setAccessToken(payload.accessToken);
    onSessionChange?.({ user: payload.user, accessToken: payload.accessToken });
  }, [onSessionChange]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" })
      .then(async (response) => ({ response, body: await response.json().catch(() => ({})) as AuthPayload }))
      .then(({ response, body }) => {
        if (!cancelled && response.ok && body.user && body.accessToken) acceptSession(body);
      })
      .catch(() => undefined)
      .finally(() => { if (!cancelled) setChecking(false); });
    return () => { cancelled = true; };
  }, [acceptSession]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true); setMessage(""); setMessageError(false);
    try {
      const endpoint = mode === "register" ? "register" : "login";
      const body = await fetch(`/api/v1/auth/${endpoint}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, ...(mode === "register" ? { displayName } : {}) }),
      }).then(async (response) => {
        const payload = await response.json().catch(() => ({})) as AuthPayload;
        if (!response.ok) throw new Error(payload.message ?? `Request failed (${response.status}).`);
        return payload;
      });
      acceptSession(body);
      setPassword("");
      setMessage(mode === "register" ? "Citizen account created. You're signed in." : "Signed in successfully.");
    } catch (error) {
      setMessageError(true);
      setMessage(error instanceof Error ? error.message : "Could not complete the request.");
    } finally { setBusy(false); }
  };

  const logout = async () => {
    setBusy(true);
    try {
      await fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" });
    } finally {
      setUser(null); setAccessToken(null); setPassword("");
      onSessionChange?.(null);
      setMessage("Signed out. Your refresh session was revoked."); setMessageError(false); setBusy(false);
    }
  };

  return <section className="auth-panel" id="identity">
    <div className="auth-intro">
      <div className="auth-icon"><ShieldCheck size={20} /></div>
      <div className="auth-eyebrow">MODULE 02 · IDENTITY & PERMISSIONS</div>
      <h2>{user ? `Welcome, ${user.displayName}.` : "Identity with clear boundaries."}</h2>
      <p>{user
        ? "Your API session is active. Access to protected actions depends on your role and organization." 
        : "Create a citizen account or sign in. Privileged authority, contractor and platform-admin roles cannot be self-selected during signup."}</p>
      {user && <div className="auth-user-meta"><span className="auth-role">{user.role.replace("_", " ")}</span>{user.organizationName && <span>{user.organizationName}</span>}<span>{user.email}</span></div>}
      <div className="auth-safety"><CheckCircle2 size={15} /><span>Short-lived access token in memory · HttpOnly rotating refresh cookie</span></div>
    </div>
    <div className="auth-form-area">
      {checking ? <div className="auth-loading">Checking for an existing session…</div> : user ? <div className="auth-signed-in">
        <div className="auth-session-mark"><CheckCircle2 size={23} /></div>
        <div><div className="auth-session-title">Session active</div><p>Access expires after 15 minutes; the refresh cookie rotates when refreshed.</p></div>
        <button className="auth-submit auth-logout" type="button" onClick={() => void logout()} disabled={busy}><LogOut size={15} /> Sign out</button>
      </div> : <>
        <div className="auth-mode-switch" role="tablist" aria-label="Authentication mode">
          <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "selected" : ""} onClick={() => { setMode("login"); setMessage(""); }}><LogIn size={14} /> Sign in</button>
          <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "selected" : ""} onClick={() => { setMode("register"); setMessage(""); }}><UserPlus size={14} /> Create account</button>
        </div>
        <form className="auth-form" onSubmit={submit}>
          {mode === "register" && <label>Display name<input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={120} required /></label>}
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required /></label>
          <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(event) => setPassword(event.target.value)} minLength={mode === "register" ? 12 : 1} maxLength={72} required />{mode === "register" && <small>At least 12 characters with uppercase, lowercase and a number.</small>}</label>
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "login" ? "Sign in securely" : "Create citizen account"}<ArrowRight size={15} /></button>
        </form>
      </>}
      {message && <div className={`auth-message ${messageError ? "error" : ""}`} role="status">{message}</div>}
    </div>
  </section>;
}

// The token is intentionally kept only in React memory; protected API calls in later modules
// will send it as an Authorization: Bearer header instead of storing it in localStorage.
export type { User as RoadSightUser };
