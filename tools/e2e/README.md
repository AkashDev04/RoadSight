# Full-stack browser test (real frontend + real backend + real PostGIS; ML model stubbed)

Proves the whole citizen -> authority flow in headless Chromium: sign up with an 8-character password, fake camera detects a pothole,
auto-save, jurisdiction auto-assignment, authority review and verify, citizen status and notification.

1. Start PostgreSQL+PostGIS with the base schema from `db/init` (the compose database works), plus an admin user `admin@example.com` / `admin-pass-123`
   (insert with the backend's `hashPassword`, or run `backend/scripts/create-admin.ts`).
2. `python tools/e2e/ml_stub.py` (a tiny stand-in for the ML service, port 8000).
3. Start the backend on port 4210 with `ML_SERVICE_URL=http://127.0.0.1:8000`, then the frontend with `VITE_API_PROXY_TARGET=http://127.0.0.1:4210 npm run dev`.
4. `pip install playwright && playwright install chromium && python tools/e2e/fullstack.py`

It truncates the database tables it uses: point it at a throwaway database only. The real model is not exercised here.
