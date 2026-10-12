# RoadSight module roadmap

| Module | Scope | Status |
|---|---|---|
| 01 | Foundation: dashboard shell, service contracts, PostGIS schema | Delivered |
| 02 | Identity, authentication, refresh sessions, role and organization checks | User reported all checks passed |
| 03 | YOLO image/video inference and authenticated upload gateway | Basic verification reported passing; user-maintained YOLOv12 compatibility fix must remain intact |
| 04 | Location selection, image EXIF metadata, provenance, evidence storage, persisted sightings/history | Basic verification, API tests and typecheck reported passing after fixes |
| 05 | Spatial/time matching, exact-media fingerprint, canonical incident candidates, ambiguity handling | Delivered as this overlay; local integration/regression checks required |
| 06 | Authority/contractor workflow, human adjudication, assignment, repair evidence, audit/SLA notifications | Planned |
| 07 | Driver map, nearby hazards, route alerts and road condition indicators | Planned |
| 08 | Admin tools, operations, observability, deployment and retention | Planned |

## Module 05 matching rules

- Only sightings with known coordinates and at least one detection are eligible to create or join an incident candidate.
- Nearby eligible incidents are fetched using PostGIS; matching uses bounded distance and time windows, detector-class overlap, and exact media SHA-256 equality.
- Multiple similarly ranked matches are sent to `needs_review`; the algorithm does not choose arbitrarily.
- A newly created incident starts with status `candidate` and severity `unknown`. Automatic matching never verifies a hazard, assigns official severity or changes the sighting's pending human-review state.
- Sightings with unknown coordinates remain unlinked. Historical unmatched sightings can be processed by a platform administrator in bounded batches.
- Perceptual image hashes/embeddings are not implemented in this release. A media hash detects byte-identical files only.
