#!/usr/bin/env bash
# RoadSight restore. DESTRUCTIVE: replaces database contents and evidence files.
# Usage: scripts/restore.sh <db.dump> <evidence.tar.gz> --yes
# Rehearse on a staging copy first. Take a fresh backup before restoring.
set -euo pipefail
[ "${3:-}" = "--yes" ] || { echo "Refusing without --yes. This replaces the database and evidence files." >&2; exit 1; }
DB="$1"; EV="$2"; [ -s "$DB" ] && [ -s "$EV" ] || { echo "Backup files missing or empty." >&2; exit 1; }
SUM="$(dirname "$DB")/$(basename "$DB" | sed -E 's/roadsight-db-(.*)\.dump/roadsight-\1.sha256/')"
if [ -f "$SUM" ]; then ( cd "$(dirname "$DB")" && sha256sum -c "$(basename "$SUM")" ) ; else echo "Warning: no checksum file found; skipping verification."; fi
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env.production)
"${COMPOSE[@]}" stop backend proxy
"${COMPOSE[@]}" exec -T database sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' < "$DB"
"${COMPOSE[@]}" run --rm --no-deps -T --entrypoint sh backend -c 'rm -rf /app/data/evidence/* && tar xzf - -C /app/data/evidence' < "$EV"
"${COMPOSE[@]}" up -d backend proxy
echo "Restore complete. Check /api/v1/health/ready and sign in."
