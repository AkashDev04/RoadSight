"""RoadSight YOLO inference API: image/video uploads are processed in memory or temporary files."""
from __future__ import annotations

import logging
import math
import os
import tempfile
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .inference import Detector, summarise_detections

logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
logger = logging.getLogger("roadsight.ml.api")
SERVICE_NAME = os.getenv("SERVICE_NAME", "roadsight-ml-service")
detector = Detector()
IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    detector.load()
    yield


app = FastAPI(
    title="RoadSight ML Service",
    version="0.3.0",
    description="Local YOLO object detection for RoadSight image and sampled-video analysis.",
    lifespan=lifespan,
)


def _filename(upload: UploadFile) -> str:
    return Path(upload.filename or "upload").name[:180] or "upload"


def _read_upload(upload: UploadFile, limit_mb: int) -> bytes:
    # Read one byte over the configured bound so Content-Length is never trusted.
    data = upload.file.read(limit_mb * 1024 * 1024 + 1)
    if len(data) > limit_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail={
            "error": "file_too_large", "message": f"File exceeds the {limit_mb} MB limit."
        })
    if not data:
        raise HTTPException(status_code=400, detail={"error": "empty_file", "message": "Select a non-empty file."})
    return data


def _check_ready() -> None:
    if not detector.loaded:
        raise HTTPException(status_code=503, detail={
            "error": "model_not_loaded",
            "message": "YOLO inference is unavailable. Place a compatible local detection checkpoint at ml-service/models/best.pt, then rebuild/restart the ML service.",
            "load_state": detector.load_state,
        })


def _base_result(media_type: str, filename: str) -> dict[str, Any]:
    return {
        "request_id": str(uuid.uuid4()),
        "media_type": media_type,
        "filename": filename,
        "model": {
            "checkpoint_name": detector.checkpoint_name,
            "task": detector.model_task,
            "device": detector.device_label,
        },
        "note": "Model detections are preliminary evidence. They are not a road-safety certification or an official severity assessment.",
    }


def _open_image(data: bytes, filename: str) -> Image.Image:
    suffix = Path(filename).suffix.casefold()
    if suffix not in IMAGE_EXTENSIONS:
        raise HTTPException(status_code=415, detail={
            "error": "unsupported_image_type", "message": "Use JPG, JPEG, PNG, or WEBP images."
        })
    try:
        import io
        with Image.open(io.BytesIO(data)) as opened:
            if opened.format not in {"JPEG", "PNG", "WEBP"}:
                raise HTTPException(status_code=415, detail={"error": "unsupported_image_type", "message": "Decoded image must be JPEG, PNG, or WEBP."})
            width, height = opened.size
            if width < 1 or height < 1 or width > 8192 or height > 8192 or width * height > detector.max_image_pixels:
                raise HTTPException(status_code=413, detail={"error": "image_dimensions_exceeded", "message": f"Image must be at most 8192 pixels per side and {detector.max_image_pixels:,} total pixels."})
            opened.load()
            # Phone/camera JPEGs may store rotation in EXIF. Browsers apply it when
            # displaying; apply it here so boxes and model input match what users see.
            return ImageOps.exif_transpose(opened).convert("RGB")
    except HTTPException:
        raise
    except Image.DecompressionBombError as exc:
        raise HTTPException(status_code=413, detail={"error": "image_dimensions_exceeded", "message": "The image exceeds the safe decoding limit."}) from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(status_code=400, detail={"error": "invalid_image", "message": "The uploaded file could not be decoded as a valid image."}) from exc


@app.get("/")
def root():
    return {"service": SERVICE_NAME, "module": "03-detection", "health": "/health/live", "readiness": "/health/ready"}


@app.get("/health/live")
def liveness():
    return {
        "status": "alive", "service": SERVICE_NAME, "module": "03-detection",
        "model_loaded": detector.loaded, "inference_enabled": detector.loaded,
        "load_state": detector.load_state, "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/health/ready")
def readiness():
    if not detector.loaded:
        raise HTTPException(status_code=503, detail={
            "status": "not_ready", "service": SERVICE_NAME, "module": "03-detection",
            "model_loaded": False, "load_state": detector.load_state,
            "message": "Service is live, but a compatible local YOLO detection checkpoint is not loaded.",
        })
    return {"status": "ready", "service": SERVICE_NAME, "module": "03-detection", "model_loaded": True,
            "device": detector.device_label, "timestamp": datetime.now(timezone.utc).isoformat()}


@app.get("/model/info")
def model_info():
    return detector.info()


@app.post("/predict/image")
def predict_image(
    file: UploadFile = File(...),
    confidence: float = Query(default=0.25, ge=0.05, le=0.95),
    imgsz: int | None = Query(default=None, ge=320, le=1280),
    tiled: bool = Query(default=False),
):
    _check_ready()
    filename = _filename(file)
    data = _read_upload(file, detector.max_image_mb)
    image = _open_image(data, filename)
    try:
        detections, inference_ms = detector.predict_rgb(image, confidence, imgsz, tiled)
    except RuntimeError as exc:
        if str(exc) == "model_not_loaded":
            raise HTTPException(status_code=503, detail={"error": "model_not_loaded", "message": "The detection model is unavailable."}) from exc
        logger.exception("Image inference failed")
        raise HTTPException(status_code=500, detail={"error": "inference_failed", "message": "Image inference failed. Check ML-service logs."}) from excxc
    except Exception as exc:
        logger.exception("Image inference failed")
        raise HTTPException(status_code=500, detail={"error": "inference_failed", "message": "Image inference failed. Check ML-service logs."}) from exc
    summary = summarise_detections(detections)
    return {
        **_base_result("image", filename),
        "status": "detections_found" if detections else "no_detections_above_threshold",
        "input": {"width": image.width, "height": image.height, "size_bytes": len(data)},
        "confidence_threshold": confidence,
        "inference_size": Detector.clamp_size(imgsz, detector.image_size),
        "tiled": tiled,
        "inference_ms": inference_ms,
        **summary,
        "detections": detections,
        "interpretation": "No target objects above the selected threshold were found; this does not prove the road is safe." if not detections else "Review detections and the original media before acting.",
    }


@app.post("/predict/video")
def predict_video(
    file: UploadFile = File(...),
    confidence: float = Query(default=0.25, ge=0.05, le=0.95),
):
    _check_ready()
    filename = _filename(file)
    suffix = Path(filename).suffix.casefold()
    if suffix not in VIDEO_EXTENSIONS:
        raise HTTPException(status_code=415, detail={"error": "unsupported_video_type", "message": "Use MP4, MOV, AVI, MKV, or WEBM video files."})
    data = _read_upload(file, detector.max_video_mb)
    temp_path: str | None = None
    capture: cv2.VideoCapture | None = None
    try:
        with tempfile.NamedTemporaryFile(prefix="roadsight-video-", suffix=suffix, delete=False) as temp_file:
            temp_path = temp_file.name
            temp_file.write(data)
        capture = cv2.VideoCapture(temp_path)
        if not capture.isOpened():
            raise HTTPException(status_code=415, detail={"error": "video_decode_failed", "message": "This video could not be decoded by the installed OpenCV backend."})
        fps = float(capture.get(cv2.CAP_PROP_FPS) or 0)
        total_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if not math.isfinite(fps) or fps <= 0 or total_frames <= 0:
            raise HTTPException(status_code=422, detail={"error": "invalid_video_metadata", "message": "The video duration or frame rate could not be determined."})
        duration = total_frames / fps
        if duration <= 0 or duration > detector.max_video_seconds:
            raise HTTPException(status_code=413, detail={"error": "video_duration_exceeded", "message": f"Video duration must not exceed {detector.max_video_seconds} seconds."})

        expected_samples = max(1, int(duration / detector.video_sample_interval) + 1)
        sample_count = min(expected_samples, detector.max_video_frames)
        effective_interval = max(detector.video_sample_interval, duration / max(sample_count, 1))
        frame_results: list[dict[str, Any]] = []
        total_inference_ms = 0.0
        for sample_index in range(sample_count):
            timestamp_seconds = sample_index * effective_interval
            if timestamp_seconds >= duration:
                break
            capture.set(cv2.CAP_PROP_POS_MSEC, timestamp_seconds * 1000.0)
            ok, frame = capture.read()
            if not ok or frame is None:
                continue
            height, width = frame.shape[:2]
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = Image.fromarray(rgb)
            detections, inference_ms = detector.predict_rgb(image, confidence)
            total_inference_ms += inference_ms
            frame_results.append({
                "timestamp_seconds": round(timestamp_seconds, 2),
                "width": width,
                "height": height,
                **summarise_detections(detections),
                "detections": detections,
            })
        all_detections = [d for frame in frame_results for d in frame["detections"]]
        summary = summarise_detections(all_detections)
        return {
            **_base_result("video", filename),
            "status": "detections_found" if all_detections else "no_detections_above_threshold",
            "input": {"size_bytes": len(data), "duration_seconds": round(duration, 2), "fps": round(fps, 2), "frame_count": total_frames},
            "confidence_threshold": confidence,
            "sampling": {"configured_interval_seconds": detector.video_sample_interval, "effective_interval_seconds": round(effective_interval, 2), "sampled_frames": len(frame_results), "max_frames": detector.max_video_frames},
            "inference_ms": round(total_inference_ms, 2),
            **summary,
            "frame_results": frame_results,
            "interpretation": "No target objects above the selected threshold were found in sampled frames; this does not prove the road is safe." if not all_detections else "Only sampled frames were analyzed. Review the original video before acting.",
        }
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Video inference failed")
        raise HTTPException(status_code=500, detail={"error": "inference_failed", "message": "Video inference failed. Check ML-service logs."}) from exc
    finally:
        if capture is not None:
            capture.release()
        if temp_path:
            try:
                os.unlink(temp_path)
            except OSError:
                logger.warning("Temporary video could not be removed automatically.")
