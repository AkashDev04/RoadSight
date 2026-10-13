# Module 08 source audit (uploaded baseline)

## Source-derived status

| Area | Status in uploaded source snapshot | Evidence |
|---|---|---|
| YOLO image/video API | Implemented | `services/api/src/routes/detections.ts`; `services/ml-service/app/main.py` |
| Authentication and role/organization middleware | Implemented | `services/api/src/auth/middleware.ts`; `services/api/src/routes/auth.ts` |
| Sightings/evidence, duplicate matching, canonical incidents | Implemented in prior modules | migrations 003–004 and sighting/incident routes |
| Authority/contractor workflow, repair evidence, notifications/audit | Implemented in prior modules | migration 005 and `routes/workflows.ts` |
| Nearby/route driver map | Implemented in prior module | migration 006 and `routes/driver.ts` |
| Image detection visualization | Partially implemented before Module 08 | detection results showed coordinates in text; no overlay component in uploaded baseline |
| Video visualization | Partially implemented before Module 08 | sampled-frame summaries existed; no synchronized video overlay |
| Live camera | Missing before Module 08 | no `getUserMedia` camera component in uploaded baseline |
| Role-specific navigation | Partial before Module 08 | shared App mounted most panels without role-specific navigation |
| Recurrence after three days | Missing before Module 08 | no recurrence migration/domain/route in uploaded baseline |
| Platform admin organization listing UI | Partial before Module 08 | create organization and user APIs existed; no admin organization-list endpoint/panel |
| YOLO preflight | Present but vulnerable to path quoting issue | script interpolated local media path into Python source |

## Limitations of this audit

The ZIP contains no `.git` directory, so it cannot provide Git status or commit history. It also does not include `node_modules`, model weights or runtime logs. Source-level syntax transpilation and pure domain tests can be run here, but Docker/PostgreSQL integration, dependency-backed typechecking, actual checkpoint inference and browser permission workflows must be verified on the target Windows host.

Module 08 also hardens the existing incident review catalogue/detail endpoints: only authority and platform-admin roles may access them, and authority queries are scoped to their municipality plus the unclaimed intake queue. Driver-safe reads remain on the dedicated driver endpoints.
