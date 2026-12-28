import jwt, { type JwtPayload } from "jsonwebtoken";
import type { Request, RequestHandler } from "express";
import type { Pool } from "pg";
import type { PublicUser, Role, UserRow } from "./security.js";
import { toPublicUser } from "./security.js";

declare global {
  namespace Express {
    interface Request { authUser?: PublicUser; }
  }
}

export function authenticate(pool: Pool, secret: string): RequestHandler {
  return async (req: Request, res, next) => {
    const match = /^Bearer\s+(.+)$/i.exec(req.get("authorization") ?? "");
    if (!match) {
      res.status(401).json({ error: "authentication_required", message: "Sign in to access this resource." });
      return;
    }

    let payload: string | JwtPayload;
    try {
      payload = jwt.verify(match[1], secret, { algorithms: ["HS256"], issuer: "roadsight-api", audience: "roadsight-web" });
      if (typeof payload === "string" || typeof payload.sub !== "string") throw new Error("Invalid token subject");
    } catch {
      res.status(401).json({ error: "invalid_access_token", message: "Your access token is invalid or expired. Refresh your session and retry." });
      return;
    }

    try {
      const result = await pool.query<UserRow & { is_active: boolean; organization_active: boolean | null }>(
        `SELECT u.id, u.email, u.display_name, u.role, u.organization_id, u.created_at, u.last_login_at,
                u.is_active, o.name AS organization_name, o.is_active AS organization_active
         FROM app_users u LEFT JOIN organizations o ON o.id = u.organization_id
         WHERE u.id = $1`, [payload.sub],
      );
      const row = result.rows[0];
      if (!row || !row.is_active) {
        res.status(401).json({ error: "account_unavailable", message: "This account is unavailable." });
        return;
      }
      if (row.organization_id && (!row.organization_name || !row.organization_active)) {
        res.status(403).json({ error: "organization_unavailable", message: "The account organization is unavailable." });
        return;
      }
      req.authUser = toPublicUser(row);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function allowRoles(...roles: Role[]): RequestHandler {
  return (req, res, next) => {
    if (!req.authUser) {
      res.status(401).json({ error: "authentication_required", message: "Sign in to access this resource." });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: "forbidden", message: "Your role does not have permission to perform this action." });
      return;
    }
    next();
  };
}

/** Platform admins are global; authority users may access only their own organization. */
export function sameOrganization(paramName = "organizationId"): RequestHandler {
  return (req, res, next) => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: "authentication_required", message: "Sign in to access this resource." });
      return;
    }
    if (user.role === "platform_admin") { next(); return; }
    if (user.role !== "authority" || !user.organizationId || user.organizationId !== req.params[paramName]) {
      res.status(403).json({ error: "organization_scope_denied", message: "You may only access your own organization's resources." });
      return;
    }
    next();
  };
}
