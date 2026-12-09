import { useState } from "react";
import { LogOut } from "lucide-react";
import type { LiveSession } from "./session";
import { signOut } from "./session";
import { ROLE_LABEL, type Role } from "./roles";

export default function AccountView({ session, onSignedOut }: { session: LiveSession; onSignedOut: () => void }) {
  const [busy, setBusy] = useState(false);
  const u = session.user;
  return (
    <section className="rs-card" aria-label="Account">
      <dl className="rs-dl">
        <dt>Name</dt><dd>{u.displayName}</dd>
        <dt>Email</dt><dd>{u.email}</dd>
        <dt>Role</dt><dd>{ROLE_LABEL[u.role as Role]}</dd>
        <dt>Organization</dt><dd>{u.organizationName ?? "None"}</dd>
      </dl>
      <p className="rs-muted">Your session renews automatically while you use the app. Signing out revokes it on the server.</p>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={async () => { setBusy(true); await signOut(); onSignedOut(); }}><LogOut size={16} aria-hidden="true" /> {busy ? "Signing out…" : "Sign out"}</button>
    </section>
  );
}
