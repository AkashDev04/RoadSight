# RoadSight module roadmap

## Module 01 — Foundation (this ZIP)
- [x] React/TypeScript shell and service monitor
- [x] Express/TypeScript API, FastAPI service scaffold
- [x] PostgreSQL/PostGIS, Redis and Docker Compose
- [x] Initial domain schema and spatial indexes
- [x] Explicit-consent GPS diagnostic and location-provenance policy
- [ ] Run on your Windows/Docker environment and verify the checklist

## Module 02 — Identity and permissions
Secure authentication, password hashing, refresh strategy, roles (citizen, authority, contractor, platform admin), organization membership, object-level authorization and access-denial tests.

## Module 03 — Real detection
Integrate the actual YOLO checkpoint behind a versioned API; image/video inference; confidence/class output; severity workflow; safe upload limits; held-out evaluation and failure cases.

## Module 04 — Location and incident ingestion
Device GPS at live observation time; EXIF/video metadata where available; user-confirmed/manual pin fallback; provenance and accuracy fields; persisted sightings.

## Module 05 — Duplicate matching and evidence fusion
PostGIS spatial candidate search; matching on distance, road segment, time, image similarity and direction; canonical incident plus many sightings; human review when uncertain.

## Module 06 — Authority/contractor workflows
Review queue, assignments, work-order status machine, deadlines, repair evidence, authority verification, audit history, configurable SLA reminders and notification idempotency.

## Module 07 — Driver map and alerts
Nearby hazards, freshness/severity markers, route-aware visual/audio warnings, repeat suppression, road-condition index with coverage/confidence, mobile UX.

## Module 08 — Admin, reliability and deployment
Tenant/admin tools, logs, monitoring, model versioning, queue retries, email status, tests, production Docker build, HTTPS, secrets and backups.

## Definition of done for every module
1. Focused scope and documented assumptions.
2. Reproducible setup.
3. Input validation and failure behavior.
4. Test/checklist proving the feature works.
5. No invented credentials, data, or performance claims.
6. ZIP with only the module files/change notes needed to update the project.
