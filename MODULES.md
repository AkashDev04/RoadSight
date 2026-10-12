# RoadSight module roadmap

| Module | Scope | Status |
|---|---|---|
| 01 | Foundation: dashboard shell, service contracts, PostGIS schema | Delivered |
| 02 | Identity, authentication, refresh sessions, role and organization checks | User reported all checks passed |
| 03 | YOLO image/video inference and authenticated upload gateway | Integrated; current custom YOLOv12 checkpoint/container compatibility must be verified on the user's machine |
| 04 | Location selection, image EXIF metadata, provenance, evidence storage, persistent sightings and history | Delivered as this overlay; run local regression checks |
| 05 | Spatial/time/image similarity, duplicate matching and canonical road incidents | Next |
| 06 | Authority/contractor workflow, assignment, repair evidence, audit/SLA notifications | Planned |
| 07 | Driver map, nearby hazards, route alerts and road condition indicators | Planned |
| 08 | Admin tools, operations, observability, production deployment and retention | Planned |

## Module 04 scope boundary

Module 04 persists sighting evidence and how a location was chosen. It deliberately does not attach a sighting to `road_incidents` yet. A sighting starts with `incident_id = NULL` and `review_status = 'pending'`; Module 05 will consolidate duplicates into canonical incidents. Embedded video GPS-track parsing is not yet supported.
