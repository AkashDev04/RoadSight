"""Stand-in for the ML service: same HTTP contract, returns one fixed pothole. (The real model needs best.pt + torch.)"""
import json, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def _j(self,code,obj): b=json.dumps(obj).encode(); self.send_response(code); self.send_header("Content-Type","application/json"); self.send_header("Content-Length",str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.startswith("/health"): return self._j(200,{"status":"ok","ready":True})
        if self.path.startswith("/model/info"): return self._j(200,{"loaded":True,"checkpoint_name":"best.pt","checkpoint_sha256":"stub","device":"cpu"})
        self._j(404,{})
    def do_POST(self):
        n=int(self.headers.get("Content-Length","0")); self.rfile.read(n)
        if "/predict/image" in self.path:
            w,h=1280,720
            return self._j(200,{"request_id":str(uuid.uuid4()),"status":"ok","media_type":"image","filename":"frame.jpg","input":{"width":w,"height":h,"size_bytes":n,"mode":"RGB"},
              "model":{"checkpoint_name":"best.pt","task":"detect","device":"cpu"},"confidence_threshold":0.25,"inference_size":800,"tiled":False,"inference_ms":120.0,
              "detection_count":1,"max_confidence":0.83,"by_class":{"Pothole":1},"detections":[{"class_id":0,"class_name":"Pothole","confidence":0.83,"bbox_xyxy":{"x1":420.0,"y1":420.0,"x2":640.0,"y2":560.0}}],"interpretation":"stub"})
        self._j(404,{})
ThreadingHTTPServer(("127.0.0.1",8000),H).serve_forever()
