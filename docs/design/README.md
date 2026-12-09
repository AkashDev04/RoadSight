# RoadSight design system and UX (v2)

## Principles
1. **Map and evidence first.** Screens exist to help someone decide or act; decoration is secondary.
2. **AI proposes, people decide.** AI findings are labelled *candidates*; severity colours are reserved for official, authority-set severity.
3. **Honest states.** Loading, empty, error, offline, permission-denied and "unverified" states are designed, not afterthoughts.
4. **One system.** Tokens, one button set, one card style, one badge style across all roles.

## Foundations (`apps/web/src/styles/`)
- `tokens.css`: colour, radius, spacing, shadow tokens. **Light and dark themes** (`data-theme`, OS preference, or Settings: rail footer / More sheet). Palette: asphalt neutrals, lane-marking amber brand, semantic severity colours.
- Typography: **Inter Variable**, bundled and self-hosted (works under the strict CSP; no external font requests).
- `shell.css`: rail, mobile top bar and tab bar with a **More** sheet, page chrome, dashboards, sign-in.
- `ui.css`: field, button (`btn`, `btn-primary/ok/danger/ghost/sm`), card, empty-state primitives. Legacy class names map to the same look.
- Feature styles: `workflow.css` (queue, review, work orders, admin), `capture.css` (camera, auto-save), `upload.css`, `nav.css` (drive).

## Screens
- **Sign-in**: split hero and form, create-account tab, show-password, session-expired notice.
- **Home dashboards per role**: citizen (actions, report stats), authority (KPIs, incident map, decision and verification lists), contractor (KPIs, next up, rework alert), admin (KPIs, service health).
- **Citizen**: Live camera (two-column on desktop, GPS chip, readable detection labels, auto-save panel), Upload (dropzone, preview with overlays, save form with location options), My reports (progress per report), Drive (map-first with floating search/route panels, legend, voice controls).
- **Authority**: incident queue as list plus interactive map; click a marker or row to open the review panel (mini map, evidence with detector boxes, provenance, sticky decision and assignment panel); work orders with progress stepper; recurrence review.
- **Contractor**: work-order cards with progress stepper, photo upload, submit; rework notes.
- **Admin**: overview, people, organizations, audit log.
- **Mobile**: bottom tab bar (4 tabs plus More), unread badge, Drive hides the page title to maximise the map, 2-up KPI tiles.
- **Accessibility**: skip link, visible focus rings, labelled controls, live regions for status, reduced-motion support, text plus colour for severity. A full audit with assistive technology has not been done.

## Fixes found while building this
- The incident-queue map was blank (its sizing CSS lived in another screen's stylesheet).
- Auto-save posted to `/api/v1/sightings`, which only exists as GET; it now posts to `/api/v1/sightings/image`, with a contract test (`citizen/api-contract.test.ts`).
- Concurrent sign-in refreshes could look like token reuse; sign-in now uses the single-flight refresh.
- Resolved incidents were listed under "Needs review".
- Mobile top bar stretched on short pages; detector labels were unreadably small on small previews.

## How it was verified
`tools/ui-harness/shots.py` runs the real app in headless Chromium against a **mocked API** (camera, GPS and map use Chromium's fake devices) and saves screenshots for every role, in light and dark, at desktop and phone sizes. This checks layout and client logic; it does not prove behaviour against the real API, database or a real phone.

## Not done
- A hand-run usability test with real users; a full accessibility audit; i18n.
- Legacy components (`App.tsx`, `components/*Panel.tsx`, `AdminOperationsPanel`, `LiveCameraPanel`) are no longer used and can be deleted; `styles.css` must stay (detector overlay styles live there).
