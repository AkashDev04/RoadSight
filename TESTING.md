# Module 07 testing checklist

## Automated policy tests
Run in the API container after merge:

```powershell
docker compose exec -T api npm test
docker compose exec -T api npm run typecheck
```

The API test suite includes seven focused Module 07 unit tests for coordinate boundaries, invalid values, bounded distances, active-status allowlisting, authority severity mapping, suppression expiry and Haversine calculation.

## Integration script

```powershell
cd D:\Projects\RoadSight
.\scripts\verify-module-07.ps1
```

The script checks that migration `006_driver_map_alerts.sql` is recorded in `schema_migrations`, checks the `driver_alert_state` schema directly through PostgreSQL, checks API liveness, and expects the unauthenticated nearby and route-preview requests to return `401`. It intentionally uses `Invoke-WebRequest -UseBasicParsing` for Windows PowerShell compatibility.

## Manual functional checks

- [ ] YOLO image detection still works with a signed-in account.
- [ ] YOLO video inference still works with a signed-in account.
- [ ] Logged-out nearby/route requests do not succeed.
- [ ] Citizen/authority/contractor/platform-admin all use the same authenticated, driver-safe read endpoints; no role bypass was added.
- [ ] Nearby query returns only `verified`, `assigned`, `in_progress`, `awaiting_verification`, or `reopened` incidents with valid coordinates and an active status.
- [ ] Candidate, reported, under-review, resolved and rejected incidents are not returned by driver-alert endpoints.
- [ ] Unknown severity displays as `unassessed`; detector confidence is never translated into severity.
- [ ] Invalid coordinates, invalid radius/corridor values, near-identical endpoints and routes over 150 km are rejected.
- [ ] Route provider timeout, HTTP failure, malformed geometry and no-route response show a controlled error; no route is fabricated.
- [ ] Route corridor matching uses PostGIS and does not expose report submitter details, repair-evidence paths, or authority notes.
- [ ] Route preview discloses that start/destination coordinates are sent to the configured routing provider.
- [ ] Map attribution is visible. Browser map requests use the configured tile base. Ensure caching/referrer and tile policy requirements are met.
- [ ] First encounter returns `alert_state: new`; same user/incident seen again within 30 minutes returns `suppressed`; after expiry it can alert again.
- [ ] Database rows contain user/incident IDs and timestamps only, not GPS coordinates or route geometry.
- [ ] Modules 03, 04, 05, and 06 verification, tests and typechecks still pass.

## Current scope limits
No browser automation, live routing-provider test, Docker integration test, or full TypeScript build was performed while packaging this overlay. Run the above checks locally before marking Module 07 complete. The OSRM public demo is only a development/testing fallback, not production infrastructure.

<!-- RoadSight Module 08 testing -->
## Module 08 — Final integration

Run `.\scripts\verify-module-08.ps1`, `docker compose exec -T api npm test`, `docker compose exec -T api npm run typecheck`, `docker compose exec -T web npm run typecheck`, and `docker compose exec -T web npm run build`. Then follow `docs/module-08/TESTING.md` for live camera, sampled-video overlay, recurrence-review, role authorization and browser tests. Migration checks do not replace manual workflow testing.
