# Module 08 changelog

- Added live-camera preview and bounded authenticated frame inference using the existing image endpoint behavior via a dedicated 25-requests/minute API route.
- Added detection overlays on images and time-gated overlays on sampled video timestamps.
- Added role-aware navigation and workspace visibility.
- Added recurrence candidates for positive-detection sightings at least 72 hours after resolution and within 50 metres; only an authorized human decision can reopen an incident.
- Added platform-admin organization listing and organization/user provisioning UI using protected APIs.
- Fixed YOLO preflight local media path handling by passing it through a container environment variable.
- Added additive migration 007, domain tests, PowerShell verification and module-specific documentation.

<!-- RoadSight Module 08 changelog -->
## Module 08 — Final integration

- Added authenticated, rate-limited live-camera frame inference without changing the YOLOv12 ML container.
- Added image and sampled-video detection overlays and role-aware dashboard navigation.
- Added a 72-hour/50-metre recurrence candidate scan requiring authorized human review.
- Added platform-admin organization listing/provisioning UI and corrected YOLO preflight media-path argument handling.
- Added migration 007 and Windows PowerShell-compatible verification.
