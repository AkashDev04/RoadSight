# RoadSight deployment guide (single server)

Target: one Linux VPS with Docker, a domain name pointing at it, ports 80 and 443 open. Only the proxy is exposed; database, Redis, API and ML service are private to the Docker network. This is a single-server design; it is not highly available.

## 1. Prepare
1. Install Docker Engine and the Compose plugin. Create a non-root user for deployment.
2. Firewall: allow 22, 80, 443 only. Do not publish 5432, 6379, 4000 or 8000.
3. Get the code on the server and put your checkpoint at `services/ml-service/models/best.pt` (never in git). Record its hash: `sha256sum services/ml-service/models/best.pt`.
4. `cp .env.production.example .env.production`, set `SITE_ADDRESS`, then generate secrets: `openssl rand -base64 48` for `JWT_ACCESS_SECRET`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD`. `chmod 600 .env.production`. Add `.env.production` and `backups/` to `.gitignore`.
5. Replace the public demo services before real traffic: map tiles (`VITE_TILE_URL`, `TILE_ORIGIN`), routing (`ROUTING_SERVICE_URL`), search (`GEOCODER_URL`). See `docs/navigation`.

## 2. Start
```
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
docker compose -f docker-compose.prod.yml --env-file .env.production ps
curl -s https://YOUR_DOMAIN/api/v1/health/ready
curl -s https://YOUR_DOMAIN/api/v1/health/live
```
Database migrations run automatically on API start (ordered, checksummed, applied once). Never edit an applied migration; add a new file.

## 3. First platform administrator
```
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm \
  -e ADMIN_EMAIL=you@example.com -e ADMIN_DISPLAY_NAME="Your Name" -e ADMIN_PASSWORD='choose-a-long-passphrase' \
  api node dist/scripts/create-admin.js
```
Then sign in, open Operations, create organizations and users, and check the model card (SHA-256 must equal the value recorded in step 1.3).

## 4. Update and roll back
- Update: `git pull`, take a backup (section 5), then rerun the `up -d --build` command. Tag images before updating if you want instant rollback: `docker tag roadsight-api:latest roadsight-api:previous` (use your actual image names from `docker images`).
- Roll back code: check out the previous commit and rebuild. Migrations are additive and are not reverted automatically. If a migration must be undone, restore the pre-update database backup (section 5).
- Never run `docker compose down -v` (deletes database, Redis and evidence volumes).

## 5. Backups and restore
```
scripts/backup.sh ./backups 14        # database dump + evidence archive + checksums; run daily from cron
scripts/restore.sh <db.dump> <evidence.tar.gz> --yes   # destructive
```
Copy backups off the server (another host or object storage). Rehearse a restore on a staging machine before you need it. Evidence is location-sensitive citizen data: encrypt off-site copies and delete them according to your retention policy.

## 6. Monitoring
- Uptime monitor on `https://YOUR_DOMAIN/api/v1/health/ready` (checks database, Redis and ML service).
- Logs: `docker compose -f docker-compose.prod.yml --env-file .env.production logs -f --tail=200 api` (also `ml-service`, `proxy`). Docker log rotation: set `"log-driver":"json-file","log-opts":{"max-size":"10m","max-file":"5"}` in `/etc/docker/daemon.json`.
- Watch disk space (evidence volume) and the admin Overview counts (sightings without location, overdue work orders).

## 7. Security checklist
- [ ] Only ports 22/80/443 reachable from the internet.
- [ ] Secrets only in `.env.production` (mode 600), not in git or images.
- [ ] `REFRESH_COOKIE_SECURE=true`, `TRUST_PROXY=1`, HTTPS working (set in the production compose).
- [ ] First admin password changed from any temporary value; accounts reviewed under Admin > People.
- [ ] Backups run, copied off-site, and a restore has been rehearsed.
- [ ] `npm audit` results from CI reviewed.
- [ ] Privacy notice and evidence-retention policy decided (legal choice, not provided here).

## What was verified, and what was not
Verified in this repository: API and web typechecks, test suites, the compiled API starting with production-only dependencies (it stops cleanly on missing configuration), YAML and shell syntax of the compose, CI and scripts.
**Not verified** (no Docker daemon or server here): building the images, the Caddy configuration, certificate issuance, the backup and restore scripts end to end, GPU use, load behaviour.

## Known gaps
- Evidence is stored on a Docker volume, not S3-compatible object storage. The code writes and reads through the local filesystem in several places; moving to object storage needs a storage adapter (planned, not built).
- No background job queue, so no failed-jobs view.
- Single server, no automatic failover. The ML service on CPU is slow for video; GPU hosting needs a GPU-enabled ML image.
- No automated vulnerability scanning of container images; no secret manager (plain env file).
- No monitoring stack (metrics and alerts) beyond health endpoints and logs.
- The original development compose file still contains a garbled copyright character in a default attribution value and CRLF line endings; the production files are not affected.
