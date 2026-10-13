import { FormEvent, useCallback, useEffect, useState } from "react";
import { Activity, AlertTriangle, Building2, CheckCircle2, RefreshCw, UserPlus, Users } from "lucide-react";

type Organization = { id: string; name: string; organization_type: "municipality" | "contractor"; is_active: boolean; created_at: string };
type UserRow = { id: string; email: string; displayName: string; role: string; organizationId: string | null; organizationName?: string | null; createdAt: string };
type ApiError = { message?: string; error?: string };
async function api<T>(url: string, token: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init?.body) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...init, headers, cache: "no-store" });
  const body = await response.json().catch(() => ({})) as T & ApiError;
  if (!response.ok) throw new Error(body.message ?? body.error ?? `Request failed (${response.status}).`);
  return body;
}

export default function AdminOperationsPanel({ accessToken }: { accessToken: string | null }) {
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [orgName, setOrgName] = useState("");
  const [orgType, setOrgType] = useState<"municipality" | "contractor">("municipality");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"citizen" | "authority" | "contractor">("authority");
  const [organizationId, setOrganizationId] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!accessToken) return;
    setLoading(true); setError("");
    try {
      const [orgData, userData] = await Promise.all([
        api<{ organizations: Organization[] }>("/api/v1/admin/organizations", accessToken),
        api<{ users: UserRow[] }>("/api/v1/admin/users?limit=50", accessToken),
      ]);
      setOrganizations(orgData.organizations);
      setUsers(userData.users);
      setOrganizationId((current) => current || orgData.organizations[0]?.id || "");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not load admin data."); }
    finally { setLoading(false); }
  }, [accessToken]);

  useEffect(() => { void refresh(); }, [refresh]);

  const createOrganization = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accessToken) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await api<{ organization: { id: string; name: string; organizationType: "municipality" | "contractor"; createdAt: string } }>("/api/v1/admin/organizations", accessToken, {
        method: "POST", body: JSON.stringify({ name: orgName.trim(), organizationType: orgType }),
      });
      const created: Organization = { id: result.organization.id, name: result.organization.name, organization_type: result.organization.organizationType, is_active: true, created_at: result.organization.createdAt };
      setOrganizations((current) => [created, ...current]);
      setOrganizationId(created.id);
      setOrgName("");
      setNotice(`Created ${created.name}.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create the organization."); }
    finally { setSaving(false); }
  };

  const createUser = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!accessToken) return;
    if ((role === "authority" || role === "contractor") && !organizationId) {
      setError("Create or select an organization for this role."); return;
    }
    setSaving(true); setError(""); setNotice("");
    try {
      await api<{ user: UserRow }>("/api/v1/admin/users", accessToken, {
        method: "POST", body: JSON.stringify({
          displayName: displayName.trim(), email: email.trim(), password, role,
          organizationId: role === "citizen" ? null : organizationId,
        }),
      });
      setDisplayName(""); setEmail(""); setPassword("");
      setNotice(`Created ${role.replace("_", " ")} account for ${email.trim()}.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create the account."); }
    finally { setSaving(false); }
  };

  return <section className="admin-operations" id="admin-operations" aria-labelledby="admin-operations-title">
    <header className="admin-operations-header"><div><span className="admin-operations-kicker">PLATFORM ADMINISTRATION</span><h2 id="admin-operations-title">Organizations &amp; user provisioning</h2><p>Administrative changes use the existing platform-admin-protected API. Passwords are submitted only to the provisioning endpoint and are not displayed in the user list.</p></div><button type="button" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} /> Refresh</button></header>
    {error && <div className="admin-operations-message error"><AlertTriangle size={15} /> {error}</div>}
    {notice && <div className="admin-operations-message success"><CheckCircle2 size={15} /> {notice}</div>}
    <div className="admin-operations-grid">
      <form className="admin-ops-form" onSubmit={createOrganization}>
        <div className="admin-ops-form-title"><Building2 size={17} /><strong>Create organization</strong></div>
        <label>Organization name<input value={orgName} onChange={(event) => setOrgName(event.target.value)} minLength={2} maxLength={160} required /></label>
        <label>Organization type<select value={orgType} onChange={(event) => setOrgType(event.target.value as "municipality" | "contractor")}><option value="municipality">Municipality / authority</option><option value="contractor">Contractor</option></select></label>
        <button type="submit" disabled={saving}><Building2 size={14} /> Create organization</button>
      </form>
      <form className="admin-ops-form" onSubmit={createUser}>
        <div className="admin-ops-form-title"><UserPlus size={17} /><strong>Provision user</strong></div>
        <label>Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} minLength={2} maxLength={120} required /></label>
        <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required /></label>
        <label>Temporary password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={72} autoComplete="new-password" required /><small>At least 12 characters; share it securely with the user and ask them to change it through your established process.</small></label>
        <label>Role<select value={role} onChange={(event) => {
          const nextRole = event.target.value as "citizen" | "authority" | "contractor";
          setRole(nextRole);
          if (nextRole !== "citizen") {
            const expectedType = nextRole === "authority" ? "municipality" : "contractor";
            const match = organizations.find((org) => org.is_active && org.organization_type === expectedType);
            setOrganizationId(match?.id ?? "");
          }
        }}><option value="citizen">Citizen</option><option value="authority">Authority</option><option value="contractor">Contractor</option></select></label>
        {role !== "citizen" && <label>Organization<select value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} required><option value="">Select organization</option>{organizations.filter((org) => org.is_active && org.organization_type === (role === "authority" ? "municipality" : "contractor")).map((org) => <option key={org.id} value={org.id}>{org.name}</option>)}</select></label>}
        <button type="submit" disabled={saving}><UserPlus size={14} /> Create user</button>
      </form>
    </div>
    <div className="admin-ops-list-grid">
      <div className="admin-ops-list"><div className="admin-ops-list-heading"><Building2 size={15} /><strong>Organizations</strong><span>{organizations.length}</span></div>{organizations.length === 0 ? <p>No organizations found.</p> : organizations.map((org) => <div className="admin-ops-row" key={org.id}><div><strong>{org.name}</strong><small>{org.organization_type} · {org.id}</small></div><span className={org.is_active ? "admin-active" : "admin-inactive"}>{org.is_active ? "Active" : "Inactive"}</span></div>)}</div>
      <div className="admin-ops-list"><div className="admin-ops-list-heading"><Users size={15} /><strong>Recent users</strong><span>{users.length}</span></div>{users.length === 0 ? <p>No users found.</p> : users.map((user) => <div className="admin-ops-row" key={user.id}><div><strong>{user.display_name}</strong><small>{user.email} · {user.role}{user.organization_name ? ` · ${user.organization_name}` : ""}</small></div><span className={user.is_active === false ? "admin-inactive" : "admin-active"}>{user.is_active === false ? "Inactive" : "Active"}</span></div>)}</div>
    </div>
    <p className="admin-ops-footnote"><Activity size={14} /> This panel does not provide account deactivation or password reset because those operations are not exposed by the current API. No frontend-only bypass is added.</p>
  </section>;
}
