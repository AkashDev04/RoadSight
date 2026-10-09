import os
from datetime import datetime, timezone
from fastapi import FastAPI

SERVICE_NAME = os.getenv("SERVICE_NAME", "roadsight-ml-service")
app = FastAPI(
    title="RoadSight ML Service",
    version="0.1.0",
    description="Module 01 scaffold. Actual checkpoint loading and prediction arrive in Module 03.",
)

@app.get("/")
def root():
    return {"service": SERVICE_NAME, "module": "01-foundation",
            "message": "Inference service scaffold is online; no model is loaded.", "health": "/health/live"}

@app.get("/health/live")
def liveness():
    return {"status": "scaffold_online", "service": SERVICE_NAME, "model_loaded": False,
            "inference_enabled": False, "timestamp": datetime.now(timezone.utc).isoformat()}

@app.get("/health/ready")
def readiness():
    return {"status": "scaffold_only", "service": SERVICE_NAME, "model_loaded": False,
            "inference_enabled": False, "detail": "Integrate a trained checkpoint and inference in Module 03."}
