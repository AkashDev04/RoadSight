
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    YOLO_CONFIG_DIR=/tmp/Ultralytics

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       git \
       libglib2.0-0 \
       libgl1 \
    && rm -rf /var/lib/apt/lists/*

# Install the CPU-only PyTorch build.
RUN pip install --no-cache-dir \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    torch==2.2.2+cpu \
    torchvision==0.17.2+cpu

# Install the RoadSight ML service dependencies.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Install YOLOv12 from its authors' repository.
# Do not install the unrelated PyPI Ultralytics implementation.
# YOLOV12_REF may be a branch or tag. The resolved commit is recorded and shown in
# /model/info so a compatible commit can be pinned once demonstrated with best.pt.
ARG YOLOV12_REF=main
RUN git clone --depth 1 --branch ${YOLOV12_REF} \
    https://github.com/sunsmarterjie/yolov12.git \
    /opt/yolov12 \
    && git -C /opt/yolov12 rev-parse HEAD > /opt/yolov12/.roadsight-commit \
    && pip install --no-cache-dir --no-deps -e /opt/yolov12

# Copy the RoadSight inference API.
COPY app ./app

RUN mkdir -p /app/models /app/datasets /app/evaluation

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
