# Module 01 verification checklist

Run `docker compose up --build`, then test:

## Browser
- [ ] Dashboard loads at http://localhost:5173.
- [ ] The service monitor eventually shows API, PostGIS, Redis and ML service online.
- [ ] ML service says model inference is not integrated yet (expected in Module 01).
- [ ] Click **Test device location**, grant permission, and confirm coordinates, accuracy and timestamp appear.
- [ ] Confirm the page says coordinates are not uploaded or saved.
- [ ] Clear the sample; coordinates disappear.
- [ ] Deny permission and confirm a readable error appears.

## PowerShell
```powershell
Invoke-RestMethod http://localhost:4000/api/v1/health/live
Invoke-RestMethod http://localhost:4000/api/v1/health/ready
Invoke-RestMethod http://localhost:4000/api/v1/meta
Invoke-RestMethod http://localhost:8000/health/live
Invoke-RestMethod http://localhost:8000/health/ready
docker compose ps
```

## Database
```powershell
docker compose exec database psql -U roadsight -d roadsight -c "SELECT PostGIS_Full_Version();"
docker compose exec database psql -U roadsight -d roadsight -c "\dt"
```
Tables expected: `organizations`, `app_users`, `road_incidents`, `sightings`, `work_orders`, and `audit_events`.

## Logs
```powershell
docker compose logs --tail=100 api
docker compose logs --tail=100 web
docker compose logs --tail=100 ml-service
```

This module has not been run on your exact Windows/Docker installation; the checklist is for local verification. If a check fails, share the complete command output or screenshot.
