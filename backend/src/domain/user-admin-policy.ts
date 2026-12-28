export type UserRole = "citizen" | "authority" | "contractor" | "platform_admin";
export type OrgInfo = { type: "municipality" | "contractor"; isActive: boolean } | null;
export type Target = { id: string; role: UserRole; organizationId: string | null; isActive: boolean };
export type Change = { role?: UserRole; organizationId?: string | null; isActive?: boolean };
export type Decision = { ok: true; next: { role: UserRole; organizationId: string | null; isActive: boolean } } | { ok: false; status: number; code: string; message: string };
const no = (status: number, code: string, message: string): Decision => ({ ok: false, status, code, message });

/** Safety rules for admin edits of accounts. Pure so the lockout and role/organization rules are unit-tested. */
export function decideUserChange(actorId: string, target: Target, change: Change, org: OrgInfo, activeAdminCount: number): Decision {
  const role = change.role ?? target.role;
  const organizationId = change.organizationId === undefined ? target.organizationId : change.organizationId;
  const isActive = change.isActive ?? target.isActive;
  if (role === target.role && organizationId === target.organizationId && isActive === target.isActive) return no(400, "no_change", "Nothing to change.");
  if (change.role === "platform_admin" && target.role !== "platform_admin") return no(400, "invalid_role", "Platform administrators are bootstrapped separately and cannot be granted here.");
  if (target.role === "platform_admin" && (role !== target.role || organizationId !== target.organizationId)) return no(400, "admin_immutable", "A platform administrator's role and organization cannot be changed here.");
  if (target.id === actorId && (role !== target.role || !isActive)) return no(400, "self_lockout", "You cannot change your own role or deactivate your own account.");
  if (target.role === "platform_admin" && target.isActive && !isActive && activeAdminCount <= 1) return no(409, "last_admin", "The last active platform administrator cannot be deactivated.");
  if (role === "citizen" && organizationId) return no(400, "invalid_organization_assignment", "Citizen accounts must not belong to an organization.");
  if ((role === "authority" || role === "contractor") && !organizationId) return no(400, "organization_required", `${role} accounts must belong to an organization.`);
  if (organizationId && role !== "platform_admin") {
    const expected = role === "authority" ? "municipality" : "contractor";
    if (!org || org.type !== expected || (!org.isActive && organizationId !== target.organizationId)) return no(400, "invalid_organization_assignment", `This role requires an active ${expected} organization.`);
  }
  return { ok: true, next: { role, organizationId, isActive } };
}
