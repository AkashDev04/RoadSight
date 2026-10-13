# RoadSight module roadmap

| Module | Scope | Status in this overlay |
|---|---|---|
| 01 | Foundation, Compose services, PostGIS schema and dashboard | Existing |
| 02 | Identity, secure sessions, four roles and organization boundaries | Existing |
| 03 | YOLO image/video inference and authenticated upload flow | Existing; preserve the official YOLOv12 fix |
| 04 | Location provenance, metadata extraction and stored sightings | Existing |
| 05 | Duplicate matching and canonical incident candidates | Existing |
| 06 | Authority review, contractor work orders, repair evidence, audit and reminders | Existing |
| 07 | Driver map, nearby alerts, route-aware hazard corridor and repeat suppression | This upgrade |
| 08 | Production hardening, deployments, monitoring and broader operations | Future |

Module 07 extends the existing authenticated API and PostgreSQL/PostGIS database. It does not replace Modules 03–06 or the YOLOv12 ML container.

<!-- RoadSight Module 08 roadmap -->
## Module 08 — Final integration

Scope: live-camera inference, evidence-aligned overlays, role-specific workspaces, recurrence review and operational hardening. The source patch is packaged; local database/container and browser verification are still required.
