# RoadSight navigation (Phase 4)

## What it does
- Route to a destination (search or tap the map) with turn instructions, ETA, remaining distance, live position and heading.
- Off-route detection (3 consecutive misses beyond max(35 m, 1.5 x GPS accuracy), 15 s reroute cooldown) and automatic reroute.
- Hazards on the **route corridor** (default 40 m), from authority-reviewed incidents only. Official severity drives alerts; detector confidence never does.
- Spoken alerts: severe hazards at 400 m and 120 m, once each; moderate at 250 m only if "Severe and moderate" is chosen; unassessed/minor are visual only. Simultaneous hazards are grouped; 5 s cooldown; GPS jitter cannot repeat an alert.
- Hazard statuses for the remaining route refresh every 2 minutes. The server writes no alert-suppression state for navigation.

## Services and configuration
| Setting | Where | Default | Production guidance |
|---|---|---|---|
| `ROUTING_SERVICE_URL` | API env | `https://router.project-osrm.org` | The public demo server is for demos only (no SLA, usage limits). Self-host OSRM or Valhalla, or use a commercial router. |
| `GEOCODER_URL` | API env | `https://nominatim.openstreetmap.org` | Public Nominatim allows ~1 request/second and forbids heavy use. Self-host or use a provider. Search is user-triggered only. |
| `VITE_TILE_URL` | web build env | OSM tile server | The OSM tile server is not for production traffic. Use a tile provider or self-hosted tiles and keep attribution (`VITE_TILE_ATTRIBUTION`). |

Self-hosting OSRM (untested here; follow the OSRM backend docs): download a regional extract (for example India or Maharashtra from Geofabrik), run `osrm-extract`, `osrm-partition`, `osrm-customize` with the car profile, then serve with `osrm-routed --algorithm mld`. Point `ROUTING_SERVICE_URL` at it. Keep it on the private network behind the API.

## Rate limits (per user session)
`/driver/navigate/route` 20 per minute, `/driver/navigate/hazards` 12 per minute, `/driver/geocode` 10 per minute.

## Known limits (do not oversell)
- Works only while the page is open and the screen is on (wake lock is requested). A web page cannot do dependable lock-screen or background navigation or speech; that needs a native app (Capacitor/React Native is the planned path).
- iPhone: voice starts after tapping "Start navigation" (browser rule).
- A hazard within the corridor on the opposite carriageway can still be listed; direction-of-travel filtering is not implemented.
- ETA is a proportion of the provider's duration, with no live traffic.
- Missing hazard reports never mean a road is safe; the UI says so.
- Not yet verified on a real phone, on a moving vehicle, or against a live PostGIS database in this environment.

## Tests
`backend`: `npm test` (route/geometry/geocode parsing). `frontend`: `npm test` (projection, guidance, off-route, alert dedupe).

## Update: map fix, recording while driving, unreviewed detections
**Root cause of "route not highlighted / potholes not on the map":** MapLibre 6 could not load its web worker through the bundler (`Worker failed to load`). Route and hazard layers are GeoJSON and need that worker, so the basemap showed but the route and markers never drew. Fixed by bundling the worker explicitly in `NavMap.tsx`. Verified by rendering the real map component in headless Chromium: in the dev server and in the production build, and under the production Content-Security-Policy, the route, severity markers and destination pin render. (Tiles were stubbed in that test; the screenshot check covers route/marker drawing, not tile imagery.) The map now also zooms to the route when it is calculated and centres on your first GPS fix.

**Marker colours:** red / orange / green = authority-assessed severe / moderate / minor; grey = reviewed, not rated; **purple = unreviewed AI detection** (any user's, last 30 days); **teal = recorded by you on this trip**. Unreviewed detections have no severity until an authority reviews them.

**Voice:** default "Authority-assessed severe only". A newly detected pothole is unreviewed, so it will not trigger a *severe* alert until an authority verifies it and sets severity. To hear alerts for your own test data choose "Also unreviewed AI detections" (speaks "Possible pothole ahead in N metres"). "Test voice" checks that the browser can speak.

**Recording while driving:** tick "Record potholes with the camera while driving" before Start. After one-time consent the camera analyses a frame about every 3 s; frames with a fresh, accurate GPS fix and confidence at or above your threshold (default 35%) are saved automatically as sightings with `live_camera` location provenance. Duplicates (same place within 25 m / 20 s) are ignored; at most 12 saves per minute. Frames without a fresh GPS fix are **never** saved automatically; they are counted as "skipped (no GPS)". Failed saves retry twice, then can be retried by hand. A trip summary appears at arrival or when navigation ends. The same auto-save is available on Report > Live camera.

**Saved immediately, not "after the route":** the signed receipt that authorises a save expires after 30 minutes and the GPS proof is only valid for seconds, so deferring saves to the end of a long route would lose them. Saving happens as detections occur.

**Not verified:** a real phone in a moving vehicle, the full camera, save and map loop against a live API and database, battery and heat when running camera, GPS and map together. Keep the phone mounted and charging; do not interact while driving.


## Hazard alerts (v2)
Severe, authority-assessed potholes escalate at 500, 200, 100 and 50 m, then a **critical full-screen alarm at 20 m** with an alarm sound and a long vibration pattern. Moderate: 250 m, 100 m, 20 m. Minor and unreviewed AI detections are visual-only unless enabled. Each step fires once per hazard (GPS jitter cannot repeat it), and a step is still fired if fast GPS samples skip past the last 20 m. Sound is synthesised in the browser (no audio files). Settings (voice, sound, vibration, volume, which severities) are stored per device. iPhone browsers do not support vibration; audio needs the Start tap to unlock. Tested by simulating a drive past a severe and a moderate pothole.
