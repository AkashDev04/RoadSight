import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";

/** Runs ordered, checksummed SQL migrations exactly once without resetting user data. */
export async function runMigrations(pool: Pool): Promise<void> {
  const directory = path.resolve(process.cwd(), "migrations");
  const files = (await readdir(directory)).filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  for (const filename of files) {
    const sql = await readFile(path.join(directory, filename), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const previous = await pool.query<{ checksum: string }>(
      "SELECT checksum FROM schema_migrations WHERE version = $1", [filename],
    );
    if (previous.rowCount) {
      if (previous.rows[0]?.checksum !== checksum) {
        throw new Error(`Migration ${filename} was edited after application. Add a new migration instead of modifying an applied migration.`);
      }
      continue;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (version, checksum) VALUES ($1, $2)", [filename, checksum]);
      await client.query("COMMIT");
      console.log(`[roadsight-api] applied migration ${filename}`);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
