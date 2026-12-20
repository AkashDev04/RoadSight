# Migrating from the earlier layout

Old folders -> new: `apps/web` -> `frontend`, `services/api` -> `backend`, `services/ml-service` -> `ml-service`, `infra/postgres/init` -> `db/init`. Compose services were renamed `api` -> `backend`, `web` -> `frontend`. Removed: `patches/`, `payload/`, module notes, and unused legacy components.

1. Keep your existing project untouched. Unzip this project next to it.
2. Copy `ml-service/models/best.pt` (and your `.env`) into the new project. Keep the same compose project name or database volume to keep your data.
3. Do **not** run `docker compose down -v`. Start with `docker compose up --build`: migration `008_jurisdiction_and_status.sql` applies automatically (it only adds columns, a function and an index).
4. Sign in as platform admin, create your municipalities, and set their boundaries (Operations > Jurisdictions). Existing incidents keep their current assignment; unassigned ones inside new boundaries are assigned automatically.
5. Behaviour changes to be aware of: authorities no longer see unassigned incidents; passwords need only 8 characters; the camera endpoint accepts `?quality=fast|balanced|detail|max`.
