import type { Express, NextFunction, Request, RequestHandler, Response } from "express";
import type { Pool } from "pg";
import { allowRoles, authenticate } from "../auth/middleware.js";
import { decideUserChange, type Change, type UserRole } from "../domain/user-admin-policy.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ["citizen", "authority", "contractor", "platform_admin"];
const wrap = (h: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req, res, next: NextFunction) => { void Promise.resolve(h(req, res)).catch(next); };
const bounded = (v: unknown, d: number, lo: number, hi: number) => { const n = Number.parseInt(String(v ?? ""), 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export function registerAdminOpsRoutes(app: Express, pool: Pool, jwtSecret: string): void {
  const admin = [authenticate(pool, jwtSecret), allowRoles("platform_admin")] as const;

  app.get("/api/v1/admin/system", ...admin, wrap(async (_req, res) => {
    const mlBase = (process.env.ML_SERVICE_URL ?? "http://localhost:8000").replace(/\/$/, "");
    const [counts, byRole, byIncident, byOrder, ml] = await Promise.all([
      pool.query(`SELECT
        (SELECT count(*) FROM app_users WHERE is_active)::int AS users_active,
        (SELECT count(*) FROM app_users WHERE NOT is_active)::int AS users_inactive,
        (SELECT count(*) FROM organizations WHERE is_active)::int AS organizations_active,
        (SELECT count(*) FROM organizations WHERE NOT is_active)::int AS organizations_inactive,
        (SELECT count(*) FROM road_incidents)::int AS incidents_total,
        (SELECT count(*) FROM sightings WHERE created_at > now() - interval '24 hours')::int AS sightings_24h,
        (SELECT count(*) FROM sightings WHERE latitude IS NULL)::int AS sightings_without_location,
        (SELECT count(*) FROM work_orders WHERE status NOT IN ('verified','rejected','cancelled') AND due_at < now())::int AS overdue_work_orders`),
      pool.query("SELECT role, count(*)::int AS n FROM app_users WHERE is_active GROUP BY role ORDER BY role"),
      pool.query("SELECT status, count(*)::int AS n FROM road_incidents GROUP BY status ORDER BY n DESC"),
      pool.query("SELECT status, count(*)::int AS n FROM work_orders GROUP BY status ORDER BY n DESC"),
      fetch(`${mlBase}/model/info`, { signal: AbortSignal.timeout(3000) })
        .then(async (r) => (r.ok ? { status: "ok", info: await r.json() as unknown } : { status: "error", message: `ML service returned HTTP ${r.status}` }))
        .catch(() => ({ status: "error", message: "The ML service could not be reached." })),
    ]);
    res.json({ counts: counts.rows[0], usersByRole: byRole.rows, incidentsByStatus: byIncident.rows, workOrdersByStatus: byOrder.rows, ml, generatedAt: new Date().toISOString(),
      note: "There is no background job queue yet, so there are no failed jobs to list. Operational failures appear in the audit log and service logs." });
  }));

  app.get("/api/v1/admin/people", ...admin, wrap(async (req, res) => {
    const limit = bounded(req.query.limit, 25, 1, 100), page = bounded(req.query.page, 1, 1, 100000);
    const role = typeof req.query.role === "string" && ROLES.includes(req.query.role) ? req.query.role : null;
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 80) : "";
    const params: unknown[] = [role, q ? `%${q.replace(/[%_\\]/g, "\\$&")}%` : null, limit, (page - 1) * limit];
    const where = "($1::text IS NULL OR u.role = $1) AND ($2::text IS NULL OR u.email ILIKE $2 OR u.display_name ILIKE $2)";
    const [rows, total] = await Promise.all([
      pool.query(`SELECT u.id, u.email, u.display_name, u.role, u.organization_id, o.name AS organization_name, u.is_active, u.created_at, u.last_login_at
                  FROM app_users u LEFT JOIN organizations o ON o.id = u.organization_id WHERE ${where} ORDER BY u.created_at DESC LIMIT $3 OFFSET $4`, params),
      pool.query(`SELECT count(*)::int AS n FROM app_users u WHERE ${where}`, params.slice(0, 2)),
    ]);
    res.json({ users: rows.rows, page, limit, total: total.rows[0]?.n ?? 0 });
  }));

  app.patch("/api/v1/admin/users/:id", ...admin, wrap(async (req, res) => {
    if (!UUID.test(req.params.id)) { res.status(400).json({ error: "invalid_user_id", message: "User ID must be a UUID." }); return; }
    const b = (req.body ?? {}) as Record<string, unknown>;
    const change: Change = {};
    if (b.role !== undefined) { if (typeof b.role !== "string" || !ROLES.includes(b.role)) { res.status(400).json({ error: "invalid_role", message: "Unknown role." }); return; } change.role = b.role as UserRole; }
    if (b.isActive !== undefined) { if (typeof b.isActive !== "boolean") { res.status(400).json({ error: "invalid_status", message: "isActive must be true or false." }); return; } change.isActive = b.isActive; }
    if (b.organizationId !== undefined) {
      if (b.organizationId !== null && (typeof b.organizationId !== "string" || !UUID.test(b.organizationId))) { res.status(400).json({ error: "invalid_organization", message: "organizationId must be a UUID or null." }); return; }
      change.organizationId = b.organizationId as string | null;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const t = await client.query<{ id: string; role: UserRole; organization_id: string | null; is_active: boolean }>("SELECT id, role, organization_id, is_active FROM app_users WHERE id = $1 FOR UPDATE", [req.params.id]);
      const target = t.rows[0];
      if (!target) { await client.query("ROLLBACK"); res.status(404).json({ error: "user_not_found", message: "The user does not exist." }); return; }
      const nextOrgId = change.organizationId === undefined ? target.organization_id : change.organizationId;
      const o = nextOrgId ? await client.query<{ organization_type: "municipality" | "contractor"; is_active: boolean }>("SELECT organization_type, is_active FROM organizations WHERE id = $1", [nextOrgId]) : null;
      const adminCount = await client.query<{ n: number }>("SELECT count(*)::int AS n FROM app_users WHERE role = 'platform_admin' AND is_active");
      const d = decideUserChange(req.authUser!.id, { id: target.id, role: target.role, organizationId: target.organization_id, isActive: target.is_active }, change,
        o?.rows[0] ? { type: o.rows[0].organization_type, isActive: o.rows[0].is_active } : null, adminCount.rows[0]?.n ?? 0);
      if (!d.ok) { await client.query("ROLLBACK"); res.status(d.status).json({ error: d.code, message: d.message }); return; }
      await client.query("UPDATE app_users SET role = $2, organization_id = $3, is_active = $4, updated_at = now() WHERE id = $1", [target.id, d.next.role, d.next.organizationId, d.next.isActive]);
      // Access and role changes end existing refresh sessions; deactivation also blocks access tokens at once (checked per request).
      await client.query("UPDATE refresh_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [target.id]);
      await client.query("INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details) VALUES ($1, $2, 'user', $3, 'user.updated', $4::jsonb)",
        [req.authUser!.id, d.next.organizationId, target.id, JSON.stringify({ from: { role: target.role, organizationId: target.organization_id, isActive: target.is_active }, to: d.next })]);
      await client.query("COMMIT");
      res.json({ user: { id: target.id, ...d.next }, message: "Account updated. The user was signed out of existing sessions." });
    } catch (e) { await client.query("ROLLBACK").catch(() => undefined); throw e; } finally { client.release(); }
  }));

  app.get("/api/v1/admin/audit", ...admin, wrap(async (req, res) => {
    const limit = bounded(req.query.limit, 50, 1, 100);
    const entity = typeof req.query.entityType === "string" && /^[a-z_]{1,40}$/.test(req.query.entityType) ? req.query.entityType : null;
    const before = typeof req.query.before === "string" && /^\d{1,18}$/.test(req.query.before) ? req.query.before : null;
    const r = await pool.query(
      `SELECT ae.id::text AS id, ae.entity_type, ae.entity_id, ae.action, ae.details, ae.occurred_at, ae.organization_id,
              u.display_name AS actor_display_name, u.role AS actor_role
       FROM audit_events ae LEFT JOIN app_users u ON u.id = ae.actor_id
       WHERE ($1::text IS NULL OR ae.entity_type = $1) AND ($2::bigint IS NULL OR ae.id < $2::bigint)
       ORDER BY ae.id DESC LIMIT $3`, [entity, before, limit]);
    res.json({ items: r.rows, nextBefore: r.rows.length === limit ? r.rows[r.rows.length - 1].id : null });
  }));
}
