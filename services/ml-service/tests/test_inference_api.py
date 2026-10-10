from __future__ import annotations

import io
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import cv2
import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app import main
from app.inference import severity_hint_for_class, summarise_detections


SAMPLE_DETECTIONS = [{
    "class_id": 0,
    "class_name": "pothole",
    "confidence": 0.91,
    "bbox_xyxy": {"x1": 2.0, "y1": 3.0, "x2": 40.0, "y2": 45.0},
    "severity_hint": "unknown",
    "severity_hint_source": "not_available_from_model_taxonomy",
}]


def png_bytes(width: int = 80, height: int = 60) -> bytes:
    stream = io.BytesIO()
    Image.new("RGB", (width, height), color=(80, 80, 80)).save(stream, format="PNG")
    return stream.getvalue()


def short_avi_bytes() -> bytes:
    with tempfile.TemporaryDirectory() as directory:
        path = str(Path(directory) / "tiny.avi")
        writer = cv2.VideoWriter(path, cv2.VideoWriter_fourcc(*"MJPG"), 2.0, (160, 120))
        if not writer.isOpened():
            raise unittest.SkipTest("This OpenCV build does not provide an AVI writer.")
        for index in range(4):
            frame = np.zeros((120, 160, 3), dtype=np.uint8)
            cv2.rectangle(frame, (20 + index, 30), (70, 90), (120, 120, 120), -1)
            writer.write(frame)
        writer.release()
        return Path(path).read_bytes()


class InferenceHelperTests(unittest.TestCase):
    def test_severity_hint_only_uses_explicit_class_taxonomy(self):
        self.assertEqual(severity_hint_for_class("pothole_severe")[0], "high")
        self.assertEqual(severity_hint_for_class("pothole_moderate")[0], "moderate")
        self.assertEqual(severity_hint_for_class("pothole_minor")[0], "low")
        self.assertEqual(severity_hint_for_class("pothole")[0], "unknown")

    def test_summary_counts_labels_and_confidence(self):
        result = summarise_detections([
            {"class_name": "pothole", "confidence": 0.91, "severity_hint": "unknown"},
            {"class_name": "pothole", "confidence": 0.62, "severity_hint": "unknown"},
            {"class_name": "crack", "confidence": 0.75, "severity_hint": "low"},
        ])
        self.assertEqual(result["detection_count"], 3)
        self.assertEqual(result["by_class"], {"pothole": 2, "crack": 1})
        self.assertEqual(result["max_confidence"], 0.91)


class InferenceEndpointTests(unittest.TestCase):
    def setUp(self):
        self._old_state = (
            main.detector.model, main.detector.loaded, main.detector.load_state,
            main.detector.device, main.detector.model_task, main.detector.max_image_mb,
            main.detector.max_video_seconds, main.detector.max_image_pixels,
        )

    def tearDown(self):
        (
            main.detector.model, main.detector.loaded, main.detector.load_state,
            main.detector.device, main.detector.model_task, main.detector.max_image_mb,
            main.detector.max_video_seconds, main.detector.max_image_pixels,
        ) = self._old_state

    def _activate_test_detector(self):
        main.detector.model = SimpleNamespace(names={0: "pothole"})
        main.detector.loaded = True
        main.detector.load_state = "loaded"
        main.detector.device = "cpu"
        main.detector.model_task = "detect"

    def test_liveness_stays_up_but_readiness_fails_without_checkpoint(self):
        def unloaded():
            main.detector.model = None
            main.detector.loaded = False
            main.detector.load_state = "checkpoint_missing"
        with patch.object(main.detector, "load", side_effect=unloaded):
            with TestClient(main.app) as client:
                self.assertEqual(client.get("/health/live").status_code, 200)
                ready = client.get("/health/ready")
                self.assertEqual(ready.status_code, 503)
                self.assertEqual(ready.json()["detail"]["load_state"], "checkpoint_missing")
                prediction = client.post("/predict/image", files={"file": ("road.jpg", b"data", "image/jpeg")})
                self.assertEqual(prediction.status_code, 503)
                self.assertEqual(prediction.json()["detail"]["error"], "model_not_loaded")

    def test_image_prediction_returns_detection_metadata(self):
        def loaded(): self._activate_test_detector()
        with patch.object(main.detector, "load", side_effect=loaded), patch.object(main.detector, "predict_rgb", return_value=(SAMPLE_DETECTIONS, 12.5)):
            with TestClient(main.app) as client:
                response = client.post("/predict/image?confidence=0.25", files={"file": ("road.png", png_bytes(), "image/png")})
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body["status"], "detections_found")
                self.assertEqual(body["detection_count"], 1)
                self.assertEqual(body["detections"][0]["class_name"], "pothole")
                self.assertEqual(body["input"]["width"], 80)
                self.assertEqual(body["model"]["device"], "cpu")

    def test_unsupported_image_extension_is_rejected(self):
        def loaded(): self._activate_test_detector()
        with patch.object(main.detector, "load", side_effect=loaded):
            with TestClient(main.app) as client:
                response = client.post("/predict/image", files={"file": ("road.gif", png_bytes(), "image/gif")})
                self.assertEqual(response.status_code, 415)

    def test_invalid_image_bytes_are_rejected(self):
        def loaded(): self._activate_test_detector()
        with patch.object(main.detector, "load", side_effect=loaded):
            with TestClient(main.app) as client:
                response = client.post("/predict/image", files={"file": ("road.jpg", b"not really an image", "image/jpeg")})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["detail"]["error"], "invalid_image")

    def test_image_upload_size_limit_is_enforced(self):
        def loaded(): self._activate_test_detector()
        main.detector.max_image_mb = 1
        with patch.object(main.detector, "load", side_effect=loaded):
            with TestClient(main.app) as client:
                response = client.post("/predict/image", files={"file": ("road.jpg", b"x" * (1024 * 1024 + 1), "image/jpeg")})
                self.assertEqual(response.status_code, 413)
                self.assertEqual(response.json()["detail"]["error"], "file_too_large")

    def test_video_duration_limit_is_enforced(self):
        def loaded(): self._activate_test_detector()
        main.detector.max_video_seconds = 1
        with patch.object(main.detector, "load", side_effect=loaded):
            with TestClient(main.app) as client:
                response = client.post("/predict/video", files={"file": ("road.avi", short_avi_bytes(), "video/x-msvideo")})
                self.assertEqual(response.status_code, 413)
                self.assertEqual(response.json()["detail"]["error"], "video_duration_exceeded")

    def test_invalid_confidence_is_rejected(self):
        def loaded(): self._activate_test_detector()
        with patch.object(main.detector, "load", side_effect=loaded):
            with TestClient(main.app) as client:
                response = client.post("/predict/image?confidence=1.5", files={"file": ("road.png", png_bytes(), "image/png")})
                self.assertEqual(response.status_code, 422)

    def test_video_sampling_returns_frame_results_and_removes_temp_video(self):
        content = short_avi_bytes()
        def loaded(): self._activate_test_detector()
        with patch.object(main.detector, "load", side_effect=loaded), patch.object(main.detector, "predict_rgb", return_value=(SAMPLE_DETECTIONS, 8.0)):
            with TestClient(main.app) as client:
                response = client.post("/predict/video", files={"file": ("road.avi", content, "video/x-msvideo")})
                self.assertEqual(response.status_code, 200, response.text)
                body = response.json()
                self.assertEqual(body["media_type"], "video")
                self.assertGreaterEqual(body["sampling"]["sampled_frames"], 1)
                self.assertGreater(body["detection_count"], 0)
                self.assertTrue(body["frame_results"])


if __name__ == "__main__":
    unittest.main()
