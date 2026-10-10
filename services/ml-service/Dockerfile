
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
RUN git clone --depth 1 \
    https://github.com/sunsmarterjie/yolov12.git \
    /opt/yolov12 \
    && pip install --no-cache-dir --no-deps -e /opt/yolov12

# Copy the RoadSight inference API.
COPY app ./app

RUN mkdir -p /app/models /app/datasets /app/evaluation

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
