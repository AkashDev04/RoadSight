# RoadSight module roadmap

| Module | Scope | Status |
|---|---|---|
| 01 | Foundation: dashboard, API gateway, ML scaffold, PostGIS/Redis, health checks, opt-in GPS diagnostic | Complete |
| 02 | Identity, password hashing, access/refresh sessions, roles, organization scoping, admin provisioning, audit events | Complete in this package; verify locally |
| 03 | Real detection pipeline: load YOLO checkpoint, image/video inference, safe upload limits, held-out evaluation | Next |
| 04 | Location and incident ingestion: GPS, EXIF/video metadata, manual pin, provenance, persisted sightings | Planned |
| 05 | Duplicate matching/evidence fusion: PostGIS spatial candidate search, distance/road segment/time/image similarity | Planned |
| 06 | Authority/contractor workflows: review, assignments, work-order state machine, repair evidence, audit/SLA reminders | Planned |
| 07 | Driver map and alerts: nearby hazards, route-aware alerts, repeat suppression, road condition index | Planned |
| 08 | Admin, reliability and deployment: observability, backups, CI/CD, deployment hardening | Planned |

Each module is delivered as an overlay ZIP intended to be merged into the same permanent project root. Read its patch manifest and migration notes before copying. Preserve `.env` and database volumes. Each future schema change must be a new additive migration; do not edit a migration after it has been applied.
