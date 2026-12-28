import "dotenv/config";
import { Pool } from "pg";
import { hashPassword, validatePassword } from "../src/auth/security.js";

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const displayName = process.env.ADMIN_DISPLAY_NAME?.trim();
  const password = process.env.ADMIN_PASSWORD;
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Set ADMIN_EMAIL to a valid email.");
  if (!displayName || displayName.length < 2 || displayName.length > 120) throw new Error("Set ADMIN_DISPLAY_NAME to 2–120 characters.");
  const passwordError = validatePassword(password);
  if (passwordError) throw new Error(passwordError);

  const pool = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000 });
  try {
    const existing = await pool.query("SELECT id FROM app_users WHERE lower(email) = $1", [email]);
    if (existing.rowCount) throw new Error("An account with that email already exists. This command does not change existing accounts.");
    const passwordHash = await hashPassword(password!);
    const client = await pool.connect();
    let result: { id: string; email: string } | undefined;
    try {
      await client.query("BEGIN");
      const inserted = await client.query<{ id: string; email: string }>(
        `INSERT INTO app_users (email, password_hash, display_name, role)
         VALUES ($1, $2, $3, 'platform_admin') RETURNING id, email`,
        [email, passwordHash, displayName],
      );
      const admin = inserted.rows[0];
      result = admin;
      await client.query(
        `INSERT INTO audit_events (actor_id, entity_type, entity_id, action, details)
         VALUES ($1, 'user', $1, 'user.platform_admin_bootstrapped', '{"role":"platform_admin"}'::jsonb)`,
        [admin.id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally { client.release(); }
    console.log(`Created platform administrator ${result!.email} (${result!.id}).`);
    console.log("Remove ADMIN_EMAIL, ADMIN_DISPLAY_NAME, and ADMIN_PASSWORD from your shell environment now.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(`[roadsight-admin-create] ${error instanceof Error ? error.message : "Unexpected failure"}`);
  process.exitCode = 1;
});
