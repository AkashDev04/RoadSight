# RoadSight module roadmap

| Module | Scope | Status |
|---|---|---|
| 01 | Foundation: dashboard, API gateway, ML scaffold, PostGIS/Redis, health checks, opt-in GPS diagnostic | Complete |
| 02 | Identity, password hashing, access/refresh sessions, roles, organization scoping, admin provisioning, audit events | Complete in prior overlay; verify locally |
| 03 | YOLO checkpoint loading, authenticated image/video inference, bounded uploads, dashboard results and held-out evaluation | Implemented in this overlay; requires a compatible local `.pt` checkpoint and Windows verification |
| 04 | Location and incident ingestion: GPS/EXIF/video metadata, manual pin, provenance and persisted sightings | Next |
| 05 | Duplicate matching/evidence fusion: PostGIS spatial candidate search, distance/road segment/time/image similarity | Planned |
| 06 | Authority/contractor workflows: review, assignment, work-order state machine, repair evidence, audit/SLA reminders | Planned |
| 07 | Driver map and alerts: nearby hazards, route-aware alerts, repeat suppression, road condition index | Planned |
| 08 | Admin, reliability and deployment: observability, backups, CI/CD, deployment hardening | Planned |

Each module is an overlay merged into one permanent root. Keep `.env` and database volumes, preserve local model/data artifacts, and add new numbered migrations rather than editing applied migrations.
