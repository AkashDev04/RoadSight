import assert from "node:assert/strict";
import test from "node:test";
import { decideUserChange, type Target } from "../src/domain/user-admin-policy.js";

const t = (o: Partial<Target> = {}): Target => ({ id: "u1", role: "citizen", organizationId: null, isActive: true, ...o });
const muni = { type: "municipality" as const, isActive: true }, contr = { type: "contractor" as const, isActive: true };
const code = (d: ReturnType<typeof decideUserChange>) => (d.ok ? "ok" : d.code);

test("citizen can be promoted to authority only with an active municipality", () => {
  assert.equal(code(decideUserChange("a", t(), { role: "authority", organizationId: "m1" }, muni, 2)), "ok");
  assert.equal(code(decideUserChange("a", t(), { role: "authority", organizationId: "c1" }, contr, 2)), "invalid_organization_assignment");
  assert.equal(code(decideUserChange("a", t(), { role: "authority" }, null, 2)), "organization_required");
  assert.equal(code(decideUserChange("a", t(), { role: "authority", organizationId: "m1" }, { ...muni, isActive: false }, 2)), "invalid_organization_assignment");
});
test("moving to citizen requires clearing the organization; contractor needs a contractor org", () => {
  assert.equal(code(decideUserChange("a", t({ role: "authority", organizationId: "m1" }), { role: "citizen" }, muni, 2)), "invalid_organization_assignment");
  assert.equal(code(decideUserChange("a", t({ role: "authority", organizationId: "m1" }), { role: "citizen", organizationId: null }, null, 2)), "ok");
  assert.equal(code(decideUserChange("a", t(), { role: "contractor", organizationId: "c1" }, contr, 2)), "ok");
});
test("admins cannot be granted, edited, self-demoted or self-deactivated; last admin protected", () => {
  assert.equal(code(decideUserChange("a", t(), { role: "platform_admin" }, null, 2)), "invalid_role");
  assert.equal(code(decideUserChange("a", t({ id: "adm", role: "platform_admin" }), { role: "citizen" }, null, 2)), "admin_immutable");
  assert.equal(code(decideUserChange("adm", t({ id: "adm", role: "platform_admin" }), { isActive: false }, null, 2)), "self_lockout");
  assert.equal(code(decideUserChange("other", t({ id: "adm", role: "platform_admin" }), { isActive: false }, null, 1)), "last_admin");
  assert.equal(code(decideUserChange("other", t({ id: "adm", role: "platform_admin" }), { isActive: false }, null, 2)), "ok");
});
test("deactivate and reactivate, and no-op rejected", () => {
  assert.equal(code(decideUserChange("a", t(), { isActive: false }, null, 2)), "ok");
  assert.equal(code(decideUserChange("a", t({ isActive: false }), { isActive: true }, null, 2)), "ok");
  assert.equal(code(decideUserChange("a", t(), { isActive: true }, null, 2)), "no_change");
});
