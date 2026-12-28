import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Response } from "express";
import type { Pool, PoolClient } from "pg";

export const ROLES = ["citizen", "authority", "contractor", "platform_admin"] as const;
export type Role = (typeof ROLES)[number];
export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  organizationId: string | null;
  organizationName: string | null;
  createdAt: string;
  lastLoginAt: string | null;
};
export type UserRow = {
  id: string; email: string; display_name: string; role: Role; organization_id: string | null;
  organization_name?: string | null; created_at: Date | string; last_login_at: Date | string | null;
  is_active?: boolean;
};

export const REFRESH_COOKIE = "roadsight_refresh";
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;
export const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/api/v1/auth",
};

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    organizationId: row.organization_id,
    organizationName: row.organization_name ?? null,
    createdAt: new Date(row.created_at).toISOString(),
    lastLoginAt: row.last_login_at ? new Date(row.last_login_at).toISOString() : null,
  };
}

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Length is the only mandatory rule (8+); the most commonly guessed passwords are refused. */
const COMMON_PASSWORDS = new Set(["password", "password1", "password12", "password123", "12345678", "123456789", "1234567890", "qwertyui", "qwerty123", "qwertyuiop", "iloveyou", "11111111", "00000000", "abc12345", "abcd1234", "admin123", "letmein1", "welcome1", "welcome123", "p@ssw0rd", "passw0rd", "roadsight", "roadsight1", "12341234", "87654321", "asdfghjk", "asdf1234", "monkey123", "dragon123", "football1", "baseball1", "sunshine1", "princess1"]);
export function validatePassword(value: unknown): string | null {
  if (typeof value !== "string") return "Password is required.";
  if ([...value].length < 8) return "Password must contain at least 8 characters.";
  if (Buffer.byteLength(value, "utf8") > 72) return "Password must be at most 72 UTF-8 bytes.";
  if (/^(.)\1+$/.test(value) || COMMON_PASSWORDS.has(value.toLowerCase())) return "That password is too common. Choose something less guessable.";
  return null;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return bcrypt.compare(password, passwordHash);
}

export function signAccessToken(user: PublicUser, secret: string): string {
  return jwt.sign(
    { role: user.role, organizationId: user.organizationId },
    secret,
    { algorithm: "HS256", subject: user.id, issuer: "roadsight-api", audience: "roadsight-web", expiresIn: ACCESS_TTL_SECONDS },
  );
}

export function setRefreshCookie(res: Response, token: string, secure: boolean): void {
  res.cookie(REFRESH_COOKIE, token, { ...COOKIE_OPTIONS, secure, maxAge: REFRESH_TTL_MS });
}

export function clearRefreshCookie(res: Response, secure: boolean): void {
  res.clearCookie(REFRESH_COOKIE, { ...COOKIE_OPTIONS, secure });
}

export function readRefreshCookie(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim();
    if (name !== REFRESH_COOKIE) continue;
    try { return decodeURIComponent(part.slice(separator + 1).trim()) || null; }
    catch { return null; }
  }
  return null;
}

export async function createRefreshSession(
  poolOrClient: Pool | PoolClient,
  userId: string,
  reqInfo: { ip?: string; userAgent?: string },
): Promise<string> {
  const token = randomBytes(48).toString("base64url");
  await poolOrClient.query(
    `INSERT INTO refresh_sessions (user_id, token_hash, expires_at, ip_address, user_agent)
     VALUES ($1, $2, now() + interval '30 days', $3, $4)`,
    [userId, hashOpaqueToken(token), reqInfo.ip ?? null, reqInfo.userAgent?.slice(0, 500) ?? null],
  );
  return token;
}

export async function writeAudit(
  poolOrClient: Pool | PoolClient,
  args: { actorId?: string | null; organizationId?: string | null; entityType: string; entityId?: string | null; action: string; details?: Record<string, unknown> },
): Promise<void> {
  await poolOrClient.query(
    `INSERT INTO audit_events (actor_id, organization_id, entity_type, entity_id, action, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [args.actorId ?? null, args.organizationId ?? null, args.entityType, args.entityId ?? null, args.action, JSON.stringify(args.details ?? {})],
  );
}
