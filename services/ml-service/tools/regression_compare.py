"""Same checkpoint, same media: compare file-path input vs legacy RGB-array vs fixed BGR-array.

Run inside the ML container (read-only diagnostic; never writes the checkpoint):
  docker compose cp <media...> ml-service:/tmp/rs-media/
  docker compose exec -T ml-service python -m tools.regression_compare /tmp/rs-media/*.jpg
Optional: ROADSIGHT_IMGSZ="640,960" ROADSIGHT_CONF="0.25"
"""
from __future__ import annotations

import hashlib, json, os, sys, time
import cv2
import numpy as np
from ultralytics import YOLO

MODEL = os.getenv("MODEL_PATH", "/app/models/best.pt")
CONF = float(os.getenv("ROADSIGHT_CONF", "0.25"))
SIZES = [int(x) for x in os.getenv("ROADSIGHT_IMGSZ", "640").split(",")]
DEVICE = 0 if os.getenv("MODEL_DEVICE", "auto") in ("auto", "0") and __import__("torch").cuda.is_available() else "cpu"


def summarize(results):
    boxes = results[0].boxes if results else None
    n = 0 if boxes is None else len(boxes)
    confs = [] if n == 0 else [round(float(c), 3) for c in boxes.conf.cpu().tolist()]
    return {"count": n, "max_conf": max(confs) if confs else None, "confs": confs[:10]}


def main(paths):
    sha = hashlib.sha256(open(MODEL, "rb").read()).hexdigest()
    model = YOLO(MODEL)
    out = {"checkpoint_sha256": sha, "device": str(DEVICE), "conf": CONF, "media": []}
    for path in paths:
        bgr = cv2.imread(path)
        if bgr is None:
            out["media"].append({"file": os.path.basename(path), "error": "unreadable"}); continue
        rgb = np.ascontiguousarray(bgr[..., ::-1])
        row = {"file": os.path.basename(path), "size": list(bgr.shape[1::-1]), "runs": {}}
        for sz in SIZES:
            for label, src in (("A_file_path", path), ("B_legacy_rgb_array", rgb), ("C_fixed_bgr_array", bgr)):
                t = time.perf_counter()
                r = model.predict(source=src, conf=CONF, iou=0.45, imgsz=sz, device=DEVICE, verbose=False)
                row["runs"][f"{label}@{sz}"] = {**summarize(r), "ms": round((time.perf_counter() - t) * 1000, 1)}
        out["media"].append(row)
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main(sys.argv[1:])
