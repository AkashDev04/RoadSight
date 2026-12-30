# Live camera pipeline

Why the earlier version lagged and missed potholes, and what changed:

| Problem | Cause | Fix |
|---|---|---|
| Few frames analysed ("camera stops to check one frame") | One request at a time, 3 s gap, server limit of 25/min (0.4 frames/s) | Pipelined requests (2 to 3 in flight), about 4 frames/s, per-user limit 360/min |
| Preview stutter | JPEG encoding on the UI thread, per-second React re-renders | Encoding in a Web Worker (`OffscreenCanvas`), overlay drawn on a canvas outside React; preview is the native video |
| Phones detect almost nothing | Portrait frames were shrunk to 405 px wide | Cap the **long side** (1280 px); request up to 1920x1080; continuous focus and exposure; landscape hint and full-screen landscape |
| Blurry or weak detections | Fixed 640 px model input | Quality presets: fast 640, balanced 800, detail 960, max (sliced tiles for small, far potholes); Auto adapts to latency |
| Flicker and duplicate saves | Every frame treated independently | Tracker confirms a pothole across frames; one save per tracked pothole |
| First frame slow | Cold model | Model warm-up at start |

Diagnostics (camera resolution, frame size, frames/s, round trip, quality) are in the camera screen. Measured here with a fake camera and an instant stub server: about 4 frames/s and no long main-thread tasks (two, max 64 ms). Real throughput is limited by your ML host: on CPU expect 1 to 3 frames/s; a GPU gives the full rate. The model's accuracy on real roads still has to be evaluated on labelled data.
