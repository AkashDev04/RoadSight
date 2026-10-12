# Changelog

## Module 05 — Duplicate matching & canonical incident candidates

- Added additive migration `004_canonical_incident_matching.sql` without resetting any tables or evidence files.
- Added transaction-scoped PostGIS candidate retrieval and conservative matching using geographic distance, observation time, detector-class overlap, and exact media SHA-256.
- Added incident candidates with `severity='unknown'`; no automatic score is presented as a verified severity or authenticity determination.
- Added explicit `matched`, `created_candidate`, `needs_review`, `location_required`, and `not_candidate` dispositions distinct from human `review_status`.
- Added ambiguity handling to avoid silently choosing among similarly scored incidents, plus platform-admin batch reconciliation for earlier unmatched sightings.
- Added authenticated canonical incident list/detail endpoints that do not expose evidence filesystem paths or uploader IDs.
- Added an incident board and sighting match status in the dashboard.
- Added pure policy tests and a verification script that checks the migration directly in PostgreSQL, not in startup logs.
- Preserved the current YOLOv12 Dockerfile, requirements, inference implementation and `best.pt`; no npm dependency change or ML-service rebuild is required.
- Documented that perceptual image hashing remains unimplemented; exact SHA-256 is byte-identical evidence, not visual similarity.

## Prior modules

See previous sections in `README.md` and the Module 01–04 ZIP changelogs for the existing foundation, identity, detection, and location/evidence capabilities.
