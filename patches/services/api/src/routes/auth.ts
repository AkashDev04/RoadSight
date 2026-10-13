import type { Express, Request, Response, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Pool } from "pg";
import {
  ACCESS_TTL_SECONDS,
  clearRefreshCookie, createRefreshSession, hashOpaqueToken, hashPassword, readRefreshCookie,
  setRefreshCookie, signAccessToken, toPublicUser, validatePassword, verifyPassword, writeAudit,
  type PublicUser, type Role, type UserRow,
} from "../auth/security.js";
import { allowRoles, authenticate, sameOrganization } from "../auth/middleware.js";

export type AuthRouteConfig = { jwtSecret: string; refreshCookieSecure: boolean; allowedOrigins: string[] };
type AsyncRoute = (req: Request, res: Response) => Promise<unknown>;
const asyncRoute = (handler: AsyncRoute): RequestHandler => (req, res, next) => {
  void Promise.resolve(handler(req, res)).catch(next);
};

const USER_SELECT = `SELECT u.id, u.email, u.display_name, u.role, u.organization_id,
  u.created_at, u.last_login_at, o.name AS organization_name
  FROM app_users u LEFT JOIN organizations o ON o.id = u.organization_id`;

function clientDetails(req: Request) {
  return { ip: req.ip, userAgent: req.get("user-agent") };
}
function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}
function normalisedEmail(value: string): string { return value.trim().toLowerCase(); }
function userJson(user: PublicUser) { return { user, accessTokenExpiresIn: ACCESS_TTL_SECONDS }; }
function safePublicUser(row: UserRow): PublicUser { return toPublicUser(row); }
function cookieToken(req: Request): string | null {
  return readRefreshCookie(req.headers.cookie);
}
function setCookie(res: Response, token: string, secure: boolean) {
  setRefreshCookie(res, token, secure);
}

export function registerAuthRoutes(app: Express, pool: Pool, config: AuthRouteConfig): void {
  const authenticateUser = authenticate(pool, config.jwtSecret);
  const originCheck: RequestHandler = (req, res, next) => {
    const origin = req.get("origin");
    // Non-browser tools often omit Origin; browsers must match the explicit allowlist.
    if (origin && !config.allowedOrigins.includes(origin)) {
      res.status(403).json({ error: "origin_denied", message: "This origin is not allowed to use the RoadSight session endpoint." });
      return;
    }
    next();
  };
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "rate_limited", message: "Too many authentication attempts. Wait 15 minutes and try again." },
  });

  app.post("/api/v1/auth/register", authLimiter, asyncRoute(async (req, res) => {
    const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
    const emailValue = req.body?.email;
    const passwordValue = req.body?.password;
    if (displayName.length < 2 || displayName.length > 120) {
      res.status(400).json({ error: "invalid_display_name", message: "Display name must contain 2–120 characters." }); return;
    }
    if (!validEmail(emailValue)) {
      res.status(400).json({ error: "invalid_email", message: "Enter a valid email address." }); return;
    }
    const passwordError = validatePassword(passwordValue);
    if (passwordError) { res.status(400).json({ error: "invalid_password", message: passwordError }); return; }

    const passwordHash = await hashPassword(passwordValue as string);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<UserRow>(
        `INSERT INTO app_users (email, password_hash, display_name, role, last_login_at)
         VALUES ($1, $2, $3, 'citizen', now())
         RETURNING id, email, display_name, role, organization_id, created_at, last_login_at`,
        [normalisedEmail(emailValue), passwordHash, displayName],
      );
      const row = inserted.rows[0];
      await writeAudit(client, { actorId: row.id, entityType: "user", entityId: row.id, action: "user.registered", details: { role: "citizen" } });
      const user = safePublicUser(row);
      const refreshToken = await createRefreshSession(client, user.id, clientDetails(req));
      await client.query("COMMIT");
      setCookie(res, refreshToken, config.refreshCookieSecure);
      res.status(201).json({ ...userJson(user), accessToken: signAccessToken(user, config.jwtSecret) });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        res.status(409).json({ error: "email_in_use", message: "An account already exists for this email." }); return;
      }
      throw error;
    } finally { client.release(); }
  }));

  app.post("/api/v1/auth/login", authLimiter, asyncRoute(async (req, res) => {
    const emailValue = req.body?.email;
    const passwordValue = req.body?.password;
    if (!validEmail(emailValue) || typeof passwordValue !== "string" || Buffer.byteLength(passwordValue, "utf8") > 72) {
      res.status(400).json({ error: "invalid_credentials_format", message: "Enter a valid email and password." }); return;
    }
    const result = await pool.query<UserRow & { password_hash: string | null; is_active: boolean; organization_active: boolean | null }>(
      `SELECT u.id, u.email, u.password_hash, u.display_name, u.role, u.organization_id,
              u.created_at, u.last_login_at, u.is_active, o.name AS organization_name,
              o.is_active AS organization_active
       FROM app_users u LEFT JOIN organizations o ON o.id = u.organization_id
       WHERE lower(u.email) = $1`, [normalisedEmail(emailValue)],
    );
    const row = result.rows[0];
    const passwordOk = row?.password_hash ? await verifyPassword(passwordValue, row.password_hash) : false;
    if (!row || !row.is_active || (row.organization_id && !row.organization_active) || !passwordOk) {
      res.status(401).json({ error: "invalid_credentials", message: "Email or password is incorrect." }); return;
    }
    const client = await pool.connect();
    let refreshToken = "";
    try {
      await client.query("BEGIN");
      await client.query("UPDATE app_users SET last_login_at = now(), updated_at = now() WHERE id = $1", [row.id]);
      row.last_login_at = new Date();
      const user = safePublicUser(row);
      refreshToken = await createRefreshSession(client, user.id, clientDetails(req));
      await writeAudit(client, { actorId: user.id, organizationId: user.organizationId, entityType: "user", entityId: user.id, action: "user.login" });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
    const user = safePublicUser(row);
    setCookie(res, refreshToken, config.refreshCookieSecure);
    res.json({ ...userJson(user), accessToken: signAccessToken(user, config.jwtSecret) });
  }));

  app.post("/api/v1/auth/refresh", originCheck, authLimiter, asyncRoute(async (req, res) => {
    const oldToken = cookieToken(req);
    if (!oldToken) { clearRefreshCookie(res, config.refreshCookieSecure); res.status(401).json({ error: "refresh_required", message: "Sign in to start a session." }); return; }

    const client = await pool.connect();
    let row: (UserRow & { is_active: boolean }) | undefined;
    let newToken = "";
    try {
      await client.query("BEGIN");
      const found = await client.query<UserRow & { is_active: boolean }>(
        `SELECT u.id, u.email, u.display_name, u.role, u.organization_id, u.created_at, u.last_login_at,
                u.is_active, o.name AS organization_name
         FROM refresh_sessions rs JOIN app_users u ON u.id = rs.user_id
         LEFT JOIN organizations o ON o.id = u.organization_id
         WHERE rs.token_hash = $1 AND rs.revoked_at IS NULL AND rs.expires_at > now()
           AND u.is_active = TRUE AND (o.id IS NULL OR o.is_active = TRUE)
         FOR UPDATE OF rs`, [hashOpaqueToken(oldToken)],
      );
      row = found.rows[0];
      if (!row) {
        await client.query("ROLLBACK");
        clearRefreshCookie(res, config.refreshCookieSecure);
        res.status(401).json({ error: "invalid_refresh_token", message: "Your session expired or was revoked. Sign in again." }); return;
      }
      newToken = await createRefreshSession(client, row.id, clientDetails(req));
      await client.query(
        "UPDATE refresh_sessions SET revoked_at = now(), replaced_by_hash = $2, last_used_at = now() WHERE token_hash = $1",
        [hashOpaqueToken(oldToken), hashOpaqueToken(newToken)],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }

    const user = safePublicUser(row!);
    setCookie(res, newToken, config.refreshCookieSecure);
    res.json({ ...userJson(user), accessToken: signAccessToken(user, config.jwtSecret) });
  }));

  app.post("/api/v1/auth/logout", originCheck, asyncRoute(async (req, res) => {
    const token = cookieToken(req);
    if (token) {
      const revoked = await pool.query<{ user_id: string }>(
        "UPDATE refresh_sessions SET revoked_at = now(), last_used_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING user_id",
        [hashOpaqueToken(token)],
      );
      if (revoked.rows[0]) {
        await writeAudit(pool, { actorId: revoked.rows[0].user_id, entityType: "user", entityId: revoked.rows[0].user_id, action: "user.logout" });
      }
    }
    clearRefreshCookie(res, config.refreshCookieSecure);
    res.status(204).end();
  }));

  app.get("/api/v1/auth/me", authenticateUser, (req, res) => {
    res.json({ user: req.authUser });
  });

  app.get("/api/v1/admin/organizations", authenticateUser, allowRoles("platform_admin"), asyncRoute(async (_req, res) => {
    const result = await pool.query<{ id: string; name: string; organization_type: string; is_active: boolean; created_at: Date }>(
      "SELECT id, name, organization_type, is_active, created_at FROM organizations ORDER BY created_at DESC LIMIT 100",
    );
    res.json({ organizations: result.rows });
  }));

  app.post("/api/v1/admin/organizations", authenticateUser, allowRoles("platform_admin"), asyncRoute(async (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const organizationType = req.body?.organizationType;
    if (name.length < 2 || name.length > 160) {
      res.status(400).json({ error: "invalid_organization_name", message: "Organization name must contain 2–160 characters." }); return;
    }
    if (organizationType !== "municipality" && organizationType !== "contractor") {
      res.status(400).json({ error: "invalid_organization_type", message: "Organization type must be municipality or contractor." }); return;
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{ id: string; name: string; organization_type: string; created_at: Date }>(
        `INSERT INTO organizations (name, organization_type) VALUES ($1, $2)
         RETURNING id, name, organization_type, created_at`, [name, organizationType],
      );
      const organization = result.rows[0];
      await writeAudit(client, { actorId: req.authUser!.id, entityType: "organization", entityId: organization.id, action: "organization.created", details: { organizationType } });
      await client.query("COMMIT");
      res.status(201).json({ organization: { id: organization.id, name: organization.name, organizationType: organization.organization_type, createdAt: organization.created_at } });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  }));

  app.post("/api/v1/admin/users", authenticateUser, allowRoles("platform_admin"), asyncRoute(async (req, res) => {
    const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
    const emailValue = req.body?.email;
    const passwordValue = req.body?.password;
    const role = req.body?.role as Role;
    const organizationId = typeof req.body?.organizationId === "string" && req.body.organizationId.trim() ? req.body.organizationId.trim() : null;
    if (displayName.length < 2 || displayName.length > 120) {
      res.status(400).json({ error: "invalid_display_name", message: "Display name must contain 2–120 characters." }); return;
    }
    if (!validEmail(emailValue)) { res.status(400).json({ error: "invalid_email", message: "Enter a valid email address." }); return; }
    if (role !== "citizen" && role !== "authority" && role !== "contractor") {
      res.status(400).json({ error: "invalid_role", message: "Use citizen, authority, or contractor. Platform administrators are bootstrapped separately." }); return;
    }
    const passwordError = validatePassword(passwordValue);
    if (passwordError) { res.status(400).json({ error: "invalid_password", message: passwordError }); return; }

    if (role === "citizen" && organizationId) {
      res.status(400).json({ error: "invalid_organization_assignment", message: "Citizen accounts must not be assigned to an organization." }); return;
    }
    if ((role === "authority" || role === "contractor") && !organizationId) {
      res.status(400).json({ error: "organization_required", message: `${role} accounts must belong to an organization.` }); return;
    }
    if (organizationId) {
      const org = await pool.query<{ organization_type: string; is_active: boolean }>(
        "SELECT organization_type, is_active FROM organizations WHERE id = $1", [organizationId],
      );
      const expected = role === "authority" ? "municipality" : role === "contractor" ? "contractor" : null;
      if (!org.rows[0] || !org.rows[0].is_active || !expected || org.rows[0].organization_type !== expected) {
        res.status(400).json({ error: "invalid_organization_assignment", message: `This role requires an active ${expected ?? "compatible"} organization.` }); return;
      }
    }

    const passwordHash = await hashPassword(passwordValue as string);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const inserted = await client.query<UserRow>(
        `INSERT INTO app_users (organization_id, email, password_hash, display_name, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, email, display_name, role, organization_id, created_at, last_login_at`,
        [organizationId, normalisedEmail(emailValue), passwordHash, displayName, role],
      );
      const user = safePublicUser(inserted.rows[0]);
      await writeAudit(client, { actorId: req.authUser!.id, organizationId, entityType: "user", entityId: user.id, action: "user.provisioned", details: { role, email: user.email } });
      await client.query("COMMIT");
      res.status(201).json({ user });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        res.status(409).json({ error: "email_in_use", message: "An account already exists for this email." }); return;
      }
      throw error;
    } finally { client.release(); }
  }));

  app.get("/api/v1/admin/users", authenticateUser, allowRoles("platform_admin"), asyncRoute(async (req, res) => {
    const page = Math.max(1, Number.parseInt(String(req.query.page ?? "1"), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(req.query.limit ?? "25"), 10) || 25));
    const [users, count] = await Promise.all([
      pool.query<UserRow>(`${USER_SELECT} ORDER BY u.created_at DESC LIMIT $1 OFFSET $2`, [limit, (page - 1) * limit]),
      pool.query<{ count: string }>("SELECT count(*)::text AS count FROM app_users"),
    ]);
    res.json({ users: users.rows.map(safePublicUser), page, limit, total: Number(count.rows[0]?.count ?? 0) });
  }));

  app.get("/api/v1/organizations/:organizationId/members", authenticateUser,
    allowRoles("authority", "platform_admin"), sameOrganization(), asyncRoute(async (req, res) => {
      const organizationId = req.params.organizationId;
      const org = await pool.query<{ id: string; name: string }>("SELECT id, name FROM organizations WHERE id = $1 AND is_active = TRUE", [organizationId]);
      if (!org.rows[0]) { res.status(404).json({ error: "organization_not_found", message: "Organization not found." }); return; }
      const result = await pool.query<UserRow>(
        `${USER_SELECT} WHERE u.organization_id = $1 ORDER BY u.created_at DESC LIMIT 100`, [organizationId],
      );
      res.json({ organization: org.rows[0], members: result.rows.map(safePublicUser) });
    }));
}
