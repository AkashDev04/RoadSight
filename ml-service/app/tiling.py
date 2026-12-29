"""Pure helpers for sliced inference: small, distant potholes are missed when a large frame is shrunk to the model input size."""
from __future__ import annotations

from typing import Any


def plan_tiles(width: int, height: int, tile: int = 640, overlap: float = 0.2) -> list[tuple[int, int, int, int]]:
    """Overlapping tiles (x0, y0, x1, y1) covering the whole image. A frame no larger than one tile returns a single tile."""
    if width <= tile and height <= tile:
        return [(0, 0, width, height)]
    step = max(1, int(tile * (1.0 - overlap)))

    def starts(total: int) -> list[int]:
        if total <= tile:
            return [0]
        out = list(range(0, total - tile, step))
        out.append(total - tile)
        return sorted(set(out))

    return [(x, y, min(x + tile, width), min(y + tile, height)) for y in starts(height) for x in starts(width)]


def iou(a: dict[str, float], b: dict[str, float]) -> float:
    ix = max(0.0, min(a["x2"], b["x2"]) - max(a["x1"], b["x1"]))
    iy = max(0.0, min(a["y2"], b["y2"]) - max(a["y1"], b["y1"]))
    inter = ix * iy
    union = (a["x2"] - a["x1"]) * (a["y2"] - a["y1"]) + (b["x2"] - b["x1"]) * (b["y2"] - b["y1"]) - inter
    return inter / union if union > 0 else 0.0


def merge_detections(detections: list[dict[str, Any]], iou_threshold: float = 0.5) -> list[dict[str, Any]]:
    """Class-aware greedy NMS over detections from several tiles/passes (highest confidence wins)."""
    kept: list[dict[str, Any]] = []
    for det in sorted(detections, key=lambda d: d["confidence"], reverse=True):
        if all(k["class_id"] != det["class_id"] or iou(k["bbox_xyxy"], det["bbox_xyxy"]) < iou_threshold for k in kept):
            kept.append(det)
    return kept


def offset_detection(det: dict[str, Any], dx: float, dy: float, width: int, height: int) -> dict[str, Any]:
    b = det["bbox_xyxy"]
    clamp = lambda v, hi: round(min(max(0.0, v), float(hi)), 2)  # noqa: E731
    return {**det, "bbox_xyxy": {"x1": clamp(b["x1"] + dx, width), "y1": clamp(b["y1"] + dy, height), "x2": clamp(b["x2"] + dx, width), "y2": clamp(b["y2"] + dy, height)}}
