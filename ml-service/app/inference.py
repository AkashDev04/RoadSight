"""YOLO inference engine for RoadSight. Checkpoints are loaded only from a local file."""
from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

from .tiling import merge_detections, offset_detection, plan_tiles

logger = logging.getLogger("roadsight.ml")


def rgb_image_to_model_array(image: Image.Image) -> np.ndarray:
    """Return an HWC uint8 array in BGR order.

    Ultralytics treats an in-memory numpy array as an OpenCV (BGR) image and flips it
    to RGB internally; only file paths/PIL objects are handled differently. Passing an
    RGB array therefore feeds the network swapped channels. Keep this conversion
    explicit and covered by tests (see tests/test_preprocessing.py).
    """
    rgb = np.asarray(image.convert("RGB"))
    return np.ascontiguousarray(rgb[..., ::-1])


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def severity_hint_for_class(class_name: str) -> tuple[str, str]:
    """Use explicit taxonomy words only; never infer real-world danger from box size."""
    tokens = set(re.sub(r"[^a-z0-9]+", " ", class_name.casefold()).split())
    if tokens & {"critical", "severe", "high", "major"}:
        return "high", "class_taxonomy"
    if tokens & {"moderate", "medium", "mid"}:
        return "moderate", "class_taxonomy"
    if tokens & {"minor", "mild", "low"}:
        return "low", "class_taxonomy"
    return "unknown", "not_available_from_model_taxonomy"


def summarise_detections(detections: list[dict[str, Any]]) -> dict[str, Any]:
    by_class: dict[str, int] = {}
    by_severity_hint: dict[str, int] = {}
    for detection in detections:
        class_name = str(detection.get("class_name", "unknown"))
        severity = str(detection.get("severity_hint", "unknown"))
        by_class[class_name] = by_class.get(class_name, 0) + 1
        by_severity_hint[severity] = by_severity_hint.get(severity, 0) + 1
    confidences = [float(item["confidence"]) for item in detections if isinstance(item.get("confidence"), (float, int))]
    return {
        "detection_count": len(detections),
        "by_class": by_class,
        "by_severity_hint": by_severity_hint,
        "max_confidence": round(max(confidences), 4) if confidences else None,
    }


class Detector:
    def __init__(self) -> None:
        self.model_path = Path(os.getenv("MODEL_PATH", "/app/models/best.pt")).expanduser()
        self.requested_device = os.getenv("MODEL_DEVICE", "auto").strip().lower()
        self.confidence = self._float_env("MODEL_CONFIDENCE", 0.25, 0.05, 0.95)
        self.iou = self._float_env("MODEL_IOU", 0.45, 0.10, 0.95)
        self.image_size = self._int_env("MODEL_IMAGE_SIZE", 640, 320, 1280)
        self.max_detections = self._int_env("MODEL_MAX_DETECTIONS", 300, 1, 1000)
        self.max_image_mb = self._int_env("MAX_IMAGE_MB", 20, 1, 100)
        self.max_video_mb = self._int_env("MAX_VIDEO_MB", 100, 1, 500)
        self.max_video_seconds = self._int_env("MAX_VIDEO_DURATION_SECONDS", 120, 1, 1800)
        self.video_sample_interval = self._float_env("VIDEO_SAMPLE_INTERVAL_SECONDS", 1.0, 0.25, 30.0)
        self.max_video_frames = self._int_env("MAX_VIDEO_FRAMES", 120, 1, 600)
        self.max_image_pixels = self._int_env("MAX_IMAGE_PIXELS", 20_000_000, 1_000_000, 80_000_000)
        self.model: Any | None = None
        self.device: str | int = "cpu"
        self.loaded = False
        self.load_state = "checkpoint_missing"
        self.model_task: str | None = None
        self.checkpoint_sha256: str | None = None
        self._lock = threading.Lock()

    @staticmethod
    def _float_env(name: str, default: float, lower: float, upper: float) -> float:
        try:
            value = float(os.getenv(name, str(default)))
        except (TypeError, ValueError):
            value = default
        return value if lower <= value <= upper else default

    @staticmethod
    def _int_env(name: str, default: int, lower: int, upper: int) -> int:
        try:
            value = int(os.getenv(name, str(default)))
        except (TypeError, ValueError):
            value = default
        return value if lower <= value <= upper else default

    def load(self) -> None:
        """Attempt startup load. Keep the service alive if weights are absent, but not ready."""
        self.loaded = False
        self.model = None
        if not self.model_path.is_file():
            self.load_state = "checkpoint_missing"
            logger.warning("YOLO checkpoint not found. Expected file name: %s", self.model_path.name)
            return
        if self.model_path.suffix.casefold() != ".pt":
            self.load_state = "unsupported_checkpoint_type"
            logger.error("MODEL_PATH must point to a local Ultralytics .pt checkpoint.")
            return

        try:
            import torch
            from ultralytics import YOLO

            if self.requested_device == "auto":
                self.device = 0 if torch.cuda.is_available() else "cpu"
            elif self.requested_device in {"cpu", "-1"}:
                self.device = "cpu"
            elif self.requested_device.isdigit():
                if not torch.cuda.is_available():
                    raise RuntimeError("A numbered CUDA device was configured, but CUDA is unavailable.")
                requested_index = int(self.requested_device)
                if requested_index >= torch.cuda.device_count():
                    raise RuntimeError("The configured CUDA device index does not exist.")
                self.device = requested_index
            else:
                raise RuntimeError("MODEL_DEVICE must be 'auto', 'cpu', or a CUDA device index such as '0'.")

            self.checkpoint_sha256 = file_sha256(self.model_path)
            model = YOLO(str(self.model_path))
            task = getattr(model, "task", None)
            if task not in (None, "detect"):
                raise RuntimeError(f"Expected an object-detection checkpoint, but checkpoint task is '{task}'.")
            # A warm-up is intentionally omitted; it can consume GPU RAM and slow initial startup.
            self.model = model
            self.model_task = task or "detect"
            self.loaded = True
            self._warm_up()
            self.load_state = "loaded"
            logger.info("YOLO checkpoint loaded (task=%s, device=%s).", self.model_task, self.device_label)
        except Exception as exc:  # keep health endpoints available and report only a safe state
            self.model = None
            self.loaded = False
            self.load_state = "model_load_failed"
            logger.exception("Could not load the configured YOLO checkpoint: %s", exc)

    @property
    def device_label(self) -> str:
        return f"cuda:{self.device}" if isinstance(self.device, int) else str(self.device)

    @property
    def checkpoint_name(self) -> str | None:
        return self.model_path.name if self.loaded else None

    @staticmethod
    def runtime_info() -> dict[str, Any]:
        info: dict[str, Any] = {}
        try:
            import torch
            import ultralytics
            info.update({"torch": torch.__version__, "cuda_available": torch.cuda.is_available(),
                         "ultralytics_version": getattr(ultralytics, "__version__", "unknown"),
                         "ultralytics_path": os.path.dirname(getattr(ultralytics, "__file__", "") or "")})
        except Exception:  # provenance must never break /model/info
            pass
        commit_file = Path("/opt/yolov12/.roadsight-commit")
        if commit_file.is_file():
            info["yolov12_commit"] = commit_file.read_text(encoding="utf-8").strip()[:40]
        return info

    def info(self) -> dict[str, Any]:
        names: list[str] = []
        if self.loaded and self.model is not None:
            raw_names = getattr(self.model, "names", {})
            if isinstance(raw_names, dict):
                names = [str(name) for _, name in sorted(raw_names.items(), key=lambda pair: int(pair[0]))]
            elif isinstance(raw_names, (list, tuple)):
                names = [str(name) for name in raw_names]
        return {
            "service": "roadsight-ml-service",
            "model_loaded": self.loaded,
            "load_state": self.load_state,
            "checkpoint_name": self.checkpoint_name,
            "checkpoint_sha256": self.checkpoint_sha256 if self.loaded else None,
            "runtime": self.runtime_info() if self.loaded else None,
            "input_color_order": "BGR (explicit conversion before Ultralytics predict)",
            "task": self.model_task,
            "device": self.device_label if self.loaded else None,
            "classes": names,
            "defaults": {
                "confidence": self.confidence,
                "iou": self.iou,
                "image_size": self.image_size,
                "max_image_mb": self.max_image_mb,
                "max_video_mb": self.max_video_mb,
                "max_video_duration_seconds": self.max_video_seconds,
                "video_sample_interval_seconds": self.video_sample_interval,
                "max_video_frames": self.max_video_frames,
            },
        }

    def _warm_up(self) -> None:
        """One throwaway inference so the first live frame does not pay model/JIT start-up cost."""
        try:
            self._predict_once(Image.new("RGB", (640, 384), (114, 114, 114)), 0.5, self.image_size)
        except Exception:  # warm-up must never break start-up
            logger.warning("Model warm-up failed; first request may be slower.")

    @staticmethod
    def clamp_size(value: int | None, default: int) -> int:
        if value is None:
            return default
        return int(min(1280, max(320, round(value / 32) * 32)))

    def predict_rgb(self, image: Image.Image, confidence: float | None = None, imgsz: int | None = None, tiled: bool = False) -> tuple[list[dict[str, Any]], float]:
        """imgsz: model input size (multiple of 32). tiled: also run overlapping tiles and merge (finds small/far potholes; slower)."""
        if not self.loaded or self.model is None:
            raise RuntimeError("model_not_loaded")
        threshold = self.confidence if confidence is None else confidence
        size = self.clamp_size(imgsz, self.image_size)
        started = time.perf_counter()
        detections = self._predict_once(image, threshold, size)
        if tiled:
            width, height = image.size
            extra: list[dict[str, Any]] = []
            for (x0, y0, x1, y1) in plan_tiles(width, height, 640, 0.2):
                if (x1 - x0, y1 - y0) == (width, height):
                    continue
                crop = image.crop((x0, y0, x1, y1))
                extra.extend(offset_detection(d, x0, y0, width, height) for d in self._predict_once(crop, threshold, size))
            detections = merge_detections(detections + extra, self.iou)
        return detections, round((time.perf_counter() - started) * 1000.0, 2)

    def _predict_once(self, image: Image.Image, threshold: float, size: int) -> list[dict[str, Any]]:
        with self._lock:
            result_list = self.model.predict(
                source=rgb_image_to_model_array(image),
                conf=threshold,
                iou=self.iou,
                imgsz=size,
                device=self.device,
                max_det=self.max_detections,
                verbose=False,
                save=False,
            )
        if not result_list:
            return []
        result = result_list[0]
        boxes = getattr(result, "boxes", None)
        if boxes is None or len(boxes) == 0:
            return []

        image_width, image_height = image.size
        raw_names = getattr(result, "names", getattr(self.model, "names", {}))
        xyxy = boxes.xyxy.detach().cpu().tolist()
        class_ids = boxes.cls.detach().cpu().tolist()
        scores = boxes.conf.detach().cpu().tolist()
        detections: list[dict[str, Any]] = []
        for coords, class_id_value, score_value in zip(xyxy, class_ids, scores):
            class_id = int(class_id_value)
            if isinstance(raw_names, dict):
                class_name = str(raw_names.get(class_id, raw_names.get(str(class_id), class_id)))
            elif isinstance(raw_names, (list, tuple)) and 0 <= class_id < len(raw_names):
                class_name = str(raw_names[class_id])
            else:
                class_name = str(class_id)
            x1, y1, x2, y2 = [float(value) for value in coords]
            x1 = min(max(0.0, x1), float(image_width))
            x2 = min(max(0.0, x2), float(image_width))
            y1 = min(max(0.0, y1), float(image_height))
            y2 = min(max(0.0, y2), float(image_height))
            severity_hint, severity_source = severity_hint_for_class(class_name)
            detections.append({
                "class_id": class_id,
                "class_name": class_name,
                "confidence": round(float(score_value), 4),
                "bbox_xyxy": {
                    "x1": round(x1, 2), "y1": round(y1, 2),
                    "x2": round(x2, 2), "y2": round(y2, 2),
                },
                "severity_hint": severity_hint,
                "severity_hint_source": severity_source,
            })
        return detections
