"""Evaluate a local Ultralytics detector on a held-out dataset split."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", required=True, help="Ultralytics dataset YAML mounted in /app/datasets")
    parser.add_argument("--weights", default=os.getenv("MODEL_PATH", "/app/models/best.pt"))
    parser.add_argument("--split", choices=("val", "test"), default="test", help="Prefer test for final held-out evaluation")
    parser.add_argument("--imgsz", type=int, default=int(os.getenv("MODEL_IMAGE_SIZE", "640")))
    parser.add_argument("--device", default=os.getenv("MODEL_DEVICE", "auto"))
    parser.add_argument("--project", default="/app/evaluation")
    parser.add_argument("--name", default="roadsight-evaluation")
    args = parser.parse_args()

    weights = Path(args.weights)
    data = Path(args.data)
    if not weights.is_file():
        print(json.dumps({"error": "checkpoint_missing", "expected_file": weights.name}, indent=2), file=sys.stderr)
        return 2
    if not data.is_file():
        print(json.dumps({"error": "dataset_yaml_missing", "expected_file": str(data)}, indent=2), file=sys.stderr)
        return 2

    try:
        import torch
        from ultralytics import YOLO

        device: str | int
        if args.device == "auto":
            device = 0 if torch.cuda.is_available() else "cpu"
        elif args.device.isdigit():
            if not torch.cuda.is_available():
                raise RuntimeError("CUDA device requested but CUDA is unavailable in this runtime.")
            device = int(args.device)
        else:
            device = args.device
        model = YOLO(str(weights))
        metrics = model.val(
            data=str(data), split=args.split, imgsz=args.imgsz, device=device,
            project=args.project, name=args.name, exist_ok=False, plots=True,
        )
        box = getattr(metrics, "box", None)
        output: dict[str, Any] = {
            "weights": weights.name,
            "split": args.split,
            "device": f"cuda:{device}" if isinstance(device, int) else device,
            "metrics": {
                "precision": getattr(box, "mp", None),
                "recall": getattr(box, "mr", None),
                "mAP50": getattr(box, "map50", None),
                "mAP50_95": getattr(box, "map", None),
                "mAP75": getattr(box, "map75", None),
            },
            "speed_ms_per_image": getattr(metrics, "speed", None),
            "artifacts_directory": str(Path(args.project) / args.name),
            "note": "Use a dataset split that was held out from training and model selection. These metrics describe this dataset, not guaranteed real-world performance.",
        }
        print(json.dumps(output, indent=2, default=float))
        return 0
    except Exception as exc:
        print(json.dumps({"error": "evaluation_failed", "message": str(exc)}, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
