#!/usr/bin/env bash
# RoadSight backup: PostgreSQL dump + evidence files, with checksums and retention.
# Usage: scripts/backup.sh [backup_dir] [keep_days]     (run on the server, from the repo root)
set -euo pipefail
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env.production)
DIR="${1:-./backups}"; KEEP_DAYS="${2:-14}"; STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$DIR"; chmod 700 "$DIR"
DB_FILE="$DIR/roadsight-db-$STAMP.dump"; EV_FILE="$DIR/roadsight-evidence-$STAMP.tar.gz"

echo "Dumping database..."
"${COMPOSE[@]}" exec -T database sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$DB_FILE"
[ -s "$DB_FILE" ] || { echo "Database dump is empty; aborting." >&2; rm -f "$DB_FILE"; exit 1; }

echo "Archiving evidence..."
"${COMPOSE[@]}" exec -T backend sh -c 'tar czf - -C /app/data/evidence .' > "$EV_FILE"
[ -s "$EV_FILE" ] || { echo "Evidence archive is empty; aborting." >&2; rm -f "$EV_FILE"; exit 1; }

( cd "$DIR" && sha256sum "$(basename "$DB_FILE")" "$(basename "$EV_FILE")" > "roadsight-$STAMP.sha256" )
find "$DIR" -name 'roadsight-*' -type f -mtime +"$KEEP_DAYS" -delete
echo "Backup complete: $DB_FILE, $EV_FILE"
echo "Copy these off the server (another machine or object storage). A backup on the same disk is not a backup."
