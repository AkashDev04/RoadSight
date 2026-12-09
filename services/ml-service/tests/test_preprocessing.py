"""Regression tests: the array handed to Ultralytics must be BGR, and EXIF rotation applied."""
from __future__ import annotations

import io
import unittest

import numpy as np
from PIL import Image

from app.inference import Detector, rgb_image_to_model_array


class FakeModel:
    names = {0: "Pothole"}
    def __init__(self): self.seen = None
    def predict(self, source, **_kw):
        self.seen = source
        return []


class PreprocessingTests(unittest.TestCase):
    def test_model_array_is_bgr(self):
        image = Image.new("RGB", (4, 3), (200, 100, 10))  # R=200 G=100 B=10
        arr = rgb_image_to_model_array(image)
        self.assertEqual(arr.shape, (3, 4, 3))
        self.assertEqual(tuple(arr[0, 0]), (10, 100, 200))  # BGR order
        self.assertTrue(arr.flags["C_CONTIGUOUS"])

    def test_predict_receives_bgr(self):
        det = Detector(); det.loaded = True; det.model = FakeModel()
        det.predict_rgb(Image.new("RGB", (4, 3), (200, 100, 10)))
        self.assertEqual(tuple(det.model.seen[0, 0]), (10, 100, 200))

    def test_exif_orientation_applied(self):
        from app.main import _open_image
        img = Image.new("RGB", (40, 20), (0, 0, 0))
        exif = Image.Exif(); exif[0x0112] = 6  # rotate 90 CW when displayed
        buf = io.BytesIO(); img.save(buf, format="JPEG", exif=exif)
        out = _open_image(buf.getvalue(), "phone.jpg")
        self.assertEqual(out.size, (20, 40))


if __name__ == "__main__":
    unittest.main()
