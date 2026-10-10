# Changelog

## Module 03 — YOLO Detection Pipeline

- Added a local-only Ultralytics detection checkpoint loader with CPU/CUDA device selection and explicit readiness state.
- Added bounded image validation and inference for JPG/JPEG, PNG and WEBP.
- Added bounded video sampling, codec/metadata checks, per-frame detections and automatic temporary-file cleanup.
- Added authenticated, rate-limited API gateway upload routes with file size caps and timeout handling.
- Added dashboard upload UI, confidence-threshold control, detection summaries, bounding boxes and video frame results.
- Added held-out dataset evaluation CLI and model/dataset setup instructions.
- Added Compose mounts for model, dataset and evaluation directories; kept the ML port bound to localhost.
- No database migration or persistence of uploaded evidence was introduced.
