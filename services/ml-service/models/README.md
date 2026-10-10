# Local YOLO checkpoints

Copy a compatible **Ultralytics object-detection** checkpoint here as `best.pt`.
The default service setting is `/app/models/best.pt`; Docker Compose mounts this
folder read-only. The checkpoint is intentionally not shipped in this source ZIP.

Do not put the old Keras/TensorFlow `.h5` image-classification model here. This
service expects a YOLO `.pt` model whose task is object detection. Do not commit
private, licensed, or large dataset/model artifacts to source control.
