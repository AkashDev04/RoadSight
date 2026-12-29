import unittest

from app.tiling import iou, merge_detections, offset_detection, plan_tiles


def det(x1, y1, x2, y2, conf, cid=0):
    return {"class_id": cid, "class_name": "Pothole", "confidence": conf, "bbox_xyxy": {"x1": x1, "y1": y1, "x2": x2, "y2": y2}}


class TilingTests(unittest.TestCase):
    def test_small_image_is_one_tile(self):
        self.assertEqual(plan_tiles(500, 400), [(0, 0, 500, 400)])

    def test_tiles_cover_image_with_overlap(self):
        tiles = plan_tiles(1920, 1080, 640, 0.2)
        self.assertEqual(len(set(tiles)), len(tiles))
        self.assertEqual(min(t[0] for t in tiles), 0)
        self.assertEqual(max(t[2] for t in tiles), 1920)
        self.assertEqual(max(t[3] for t in tiles), 1080)
        for (x0, y0, x1, y1) in tiles:
            self.assertLessEqual(x1 - x0, 640)
            self.assertLessEqual(y1 - y0, 640)
        # every pixel column/row is covered
        for x in (0, 639, 640, 1279, 1919):
            self.assertTrue(any(t[0] <= x < t[2] for t in tiles))

    def test_merge_removes_duplicates_keeps_best_and_other_classes(self):
        merged = merge_detections([det(0, 0, 100, 100, 0.5), det(5, 5, 105, 105, 0.9), det(300, 300, 360, 360, 0.4), det(0, 0, 100, 100, 0.6, cid=1)], 0.5)
        self.assertEqual(len(merged), 3)
        self.assertEqual(merged[0]["confidence"], 0.9)

    def test_offset_clamps_to_image(self):
        d = offset_detection(det(10, 10, 50, 50, 0.7), 600, 300, 640, 360)
        self.assertEqual(d["bbox_xyxy"], {"x1": 610.0, "y1": 310.0, "x2": 640.0, "y2": 350.0})

    def test_iou(self):
        self.assertAlmostEqual(iou({"x1": 0, "y1": 0, "x2": 10, "y2": 10}, {"x1": 0, "y1": 0, "x2": 10, "y2": 10}), 1.0)
        self.assertEqual(iou({"x1": 0, "y1": 0, "x2": 1, "y2": 1}, {"x1": 5, "y1": 5, "x2": 6, "y2": 6}), 0.0)


if __name__ == "__main__":
    unittest.main()
