import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import type { RoadSightSession } from "../components/AuthPanel";
import { refreshSession } from "./session"; // single-flight: concurrent refreshes would look like token reuse

type Payload = Partial<RoadSightSession> & { message?: string };
export function Mark({ size = 28 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#f2b705" /><path d="M16 5v5M16 14v5M16 23v4" stroke="#2a2000" strokeWidth="3" strokeLinecap="round" /></svg>;
}
function Road() {
  return (
    <svg className="road" viewBox="0 0 600 520" aria-hidden="true">
      <defs><linearGradient id="rg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2b3140" /><stop offset="1" stopColor="#12151b" /></linearGradient></defs>
      <polygon points="250,40 350,40 600,520 0,520" fill="url(#rg)" />
      <path d="M300 60v40M300 130v52M300 215v70M300 320v96M300 450v70" stroke="#f2b705" strokeWidth="9" strokeLinecap="round" opacity=".9" />
      <ellipse cx="205" cy="360" rx="62" ry="22" fill="#0b0d11" /><ellipse cx="205" cy="360" rx="78" ry="30" fill="none" stroke="#f2b705" strokeWidth="3" strokeDasharray="7 7" />
      <rect x="143" y="322" width="124" height="22" rx="6" fill="#f2b705" /><text x="154" y="338" fontSize="13" fontWeight="700" fill="#2a2000" fontFamily="Inter, system-ui">Pothole 87%</text>
    </svg>
  );
}

export default function AuthScreen({ onSession, expired }: { onSession: (s: RoadSightSession) => void; expired?: boolean }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [show, setShow] = useState(false); const [busy, setBusy] = useState(false); const [checking, setChecking] = useState(true); const [error, setError] = useState("");

  const accept = useCallback((b: Payload) => { if (b.user && b.accessToken) onSession({ user: b.user, accessToken: b.accessToken }); }, [onSession]);
  useEffect(() => { // restore a session from the refresh cookie
    let off = false;
    refreshSession().then((res) => { if (!off && res.kind === "ok") onSession({ user: res.session.user, accessToken: res.session.accessToken }); })
      .finally(() => { if (!off) setChecking(false); });
    return () => { off = true; };
  }, [onSession]);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await fetch(`/api/v1/auth/${mode}`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, ...(mode === "register" ? { displayName: name } : {}) }) });
      const b = (await r.json().catch(() => ({}))) as Payload;
      if (!r.ok) throw new Error(b.message ?? `Request failed (${r.status}).`);
      accept(b);
    } catch (x) { setError(x instanceof Error ? x.message : "Could not complete the request."); } finally { setBusy(false); }
  };

  return (
    <div className="rs-auth">
      <section className="rs-auth-hero" aria-label="About RoadSight">
        <div className="rs-brand"><Mark size={34} /> RoadSight</div>
        <div>
          <h1>Find it.<br />Verify it.<br />Fix it.</h1>
          <p>One accountable workflow for road hazards: citizens report, authorities decide, contractors repair, and drivers are warned. AI proposes; people decide.</p>
          <ul><li><i>1</i><span>Evidence arrives with proof of where and when it was captured</span></li><li><i>2</i><span>Authorities set the official severity and assign the repair</span></li><li><i>3</i><span>Repairs are verified independently, never self-approved</span></li></ul>
        </div>
        <small style={{ color: "#8b93a1", position: "relative", maxWidth: 340 }}>Hazard data may be incomplete. A missing report never means a road is safe.</small>
        <Road />
      </section>
      <section className="rs-auth-form">
        <div className="rs-auth-card">
          {checking ? <div className="rs-skeleton" role="status" aria-label="Checking for an existing session" style={{ height: 260 }} /> : <>
            <div><h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2><p style={{ color: "var(--rs-ink-soft)", marginTop: 6 }}>{mode === "login" ? "Sign in to open your workspace." : "Citizen accounts can report hazards and use the driving map."}</p></div>
            {expired && <p className="wf-err" role="alert" style={{ margin: 0, padding: "10px 14px", borderRadius: 12 }}>Your session expired. Sign in again to continue.</p>}
            <div className="auth-tabs" role="tablist" aria-label="Sign in or create account">
              <button type="button" role="tab" aria-selected={mode === "login"} onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
              <button type="button" role="tab" aria-selected={mode === "register"} onClick={() => { setMode("register"); setError(""); }}>Create account</button>
            </div>
            <form onSubmit={submit} style={{ display: "grid", gap: 14 }}>
              {mode === "register" && <label className="field">Your name<input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={120} required /></label>}
              <label className="field">Email<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required placeholder="you@example.com" /></label>
              <label className="field">Password
                <span className="pw"><input type={show ? "text" : "password"} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} required />
                  <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></span>
                {mode === "register" && <small>Use a long passphrase. Authority, contractor and admin roles are assigned by administrators.</small>}
              </label>
              {error && <p className="wf-err" role="alert" style={{ margin: 0, padding: "10px 14px", borderRadius: 12 }}>{error}</p>}
              <button className="auth-submit" type="submit" disabled={busy}>{busy ? <><LoaderCircle size={18} className="spin" /> Please wait</> : <>{mode === "login" ? "Sign in" : "Create account"} <ArrowRight size={18} /></>}</button>
            </form>
            <p className="auth-foot">Your session uses a short-lived token and a rotating secure cookie.</p></>}
        </div>
      </section>
    </div>
  );
}
