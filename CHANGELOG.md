# Changelog

## Module 04 — Location, Metadata & Persistent Sightings

- Added additive migration for capture metadata, detection summaries, media fields, location observation time and provenance.
- Made sighting coordinates nullable only to support an explicit `unknown` source; paired coordinates remain required for any located sighting.
- Added server-side image EXIF parsing via `exifr`, strict location-mode policy, browser GPS timestamp/accuracy recording and manually entered coordinates.
- Added signed 30-minute Module 03 detection receipts tied to the current user and exact media SHA-256 digest.
- Added authenticated sighting save, detail and user-scoped history endpoints, audit events and local persistent evidence-file storage.
- Added frontend capture/save and persisted-history panels without replacing the Module 03 image/video detector UI.
- Added location policy unit tests, an API smoke-test script, and a live-container YOLOv12 compatibility/inference preflight.
- Preserved the ML service Dockerfile, requirements, inference code and model checkpoint so existing local YOLOv12 compatibility changes are not overwritten.
