import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Contract check: every POST path the web client uses for saving sightings must exist on the API.
 * (A client posting to a route that only exists as GET returns 404 and fails silently in mocks.)
 */
const api = readFileSync(new URL("../../../../services/api/src/routes/sightings.ts", import.meta.url), "utf8");
const web = ["../citizen/useAutoSave.ts", "../components/SightingCapturePanel.tsx", "../citizen/SaveSightingForm.tsx"].map((f) => { try { return readFileSync(new URL(f, import.meta.url), "utf8"); } catch { return ""; } }).join("\n");

test("saved-sighting POST routes used by the client exist on the API", () => {
  const used = new Set([...web.matchAll(/\/api\/v1\/sightings\/(image|video|\$\{[^}]+\})/g)].map((m) => m[0]));
  assert.ok(used.size > 0, "client should reference a sightings POST route");
  for (const path of used) {
    if (path.includes("${")) continue; // dynamic media_type: image or video, both checked below
    assert.ok(api.includes(`app.post("${path}"`), `API has no POST ${path}`);
  }
  assert.ok(api.includes('app.post("/api/v1/sightings/image"') && api.includes('app.post("/api/v1/sightings/video"'));
});
test("the client never POSTs to the bare /api/v1/sightings collection", () => {
  assert.ok(!/fetch\(\s*["'`]\/api\/v1\/sightings["'`]\s*,\s*\{\s*method:\s*["']POST/.test(web));
});
