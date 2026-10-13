# Module 08 patch manifest

## New payload files

- `apps/web/src/components/DetectionOverlay.tsx`
- `apps/web/src/components/LiveCameraPanel.tsx`
- `apps/web/src/components/RecurrenceReviewPanel.tsx`
- `apps/web/src/components/AdminOperationsPanel.tsx`
- `services/api/src/domain/recurrence-policy.ts`
- `services/api/src/routes/recurrence.ts`
- `services/api/migrations/007_recurrence_review.sql`
- `services/api/tests/recurrence-policy.test.ts`
- `scripts/verify-module-08.ps1`
- `docs/module-08/README.md`, `TESTING.md`, `AUDIT.md`

## Guarded replacement files

The installer hash-checks the exact uploaded source baseline before replacing these files:

- `apps/web/src/App.tsx` — role-aware navigation and workspace mounts.
- `apps/web/src/components/DetectionPanel.tsx` — camera tab, image overlays and sampled-video overlays.
- `apps/web/src/components/WorkflowsPanel.tsx` — emit incident-refresh events after workflow state changes.
- `apps/web/src/components/IncidentBoardPanel.tsx` — refresh after incident changes.
- `apps/web/src/components/DriverMapPanel.tsx` — refresh last successful search after incident changes.
- `apps/web/src/styles.css` — camera/overlay/admin/recurrence responsive styles.
- `services/api/src/routes/auth.ts` — platform-admin organization list endpoint.
- `services/api/src/routes/sightings.ts` — recurrence route registration.
- `services/api/src/routes/detections.ts` — dedicated authenticated camera-frame endpoint with a 25/minute limit.
- `services/api/src/routes/incidents.ts` — role-gate incident review catalogue/detail endpoints and apply municipality scoping.
- `services/api/src/index.ts` — Module 08 feature metadata.
- `scripts/verify-yolov12-container.ps1` — pass local media path through an environment variable, not interpolated Python source.

## Not changed

No `.env`, `best.pt`, ML Dockerfile/requirements/inference source, existing migrations, user records, evidence files or Docker volumes are included. Migration `007_recurrence_review.sql` is new and additive. No new npm or Python dependencies are added.

If any guarded target differs from both the uploaded source hash and the packaged replacement, the installer stops before changing files. Backups are written under `%TEMP%\RoadSight-Module08-Backups-*`.

<!-- RoadSight Module 08 patch manifest -->
## Module 08 additions

New payload: `DetectionOverlay.tsx`, `LiveCameraPanel.tsx`, `RecurrenceReviewPanel.tsx`, `AdminOperationsPanel.tsx`, recurrence domain/route/migration/tests, Module 08 verification, and `docs/module-08/*`.

Guarded replacements: App navigation/workspace mounts, DetectionPanel upload/camera/overlay integration, CSS, API admin organization listing, sightings route registration, API feature metadata, camera-frame rate-limited route, and YOLO preflight quoting. `scripts/install-module-08.ps1` checks exact source hashes and aborts on unrecognized changes before writing.
