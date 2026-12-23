"""RoadSight UI harness: runs the real app in headless Chromium with a MOCKED API and saves screenshots.
Usage: start `npm run dev` in frontend/ (port 5173), then
  pip install playwright pillow && playwright install chromium
  python tools/ui-harness/shots.py authority home,queue d      # d = desktop, m = phone
  SCHEME=dark python tools/ui-harness/shots.py citizen home d
Roles: citizen, authority, contractor, platform_admin, none (signed-out). Mock data lives in this file.
"""
"""RoadSight UI harness: runs the real web app in headless Chromium with a MOCKED API and saves screenshots.
Usage: start `npm run dev` in frontend (port 5173), then
  pip install playwright pillow && playwright install chromium
  python tools/ui-harness/shots.py authority home,queue d      # d = desktop, m = phone
  SCHEME=dark python tools/ui-harness/shots.py citizen home d
Roles: citizen, authority, contractor, platform_admin, none (signed-out). Mock data lives in this file.
"""
import json, re, sys, base64, os
from playwright.sync_api import sync_playwright

def _tile():
    from PIL import Image, ImageDraw; import io
    im = Image.new("RGB",(256,256),(236,233,225)); d = ImageDraw.Draw(im)
    d.rectangle([20,150,110,240], fill=(214,230,204)); d.rectangle([170,20,240,80], fill=(214,230,204))
    for x in (0,128,255): d.line([(x,0),(x,255)], fill=(255,255,255), width=9)
    for y in (0,100,255): d.line([(0,y),(255,y)], fill=(255,255,255), width=9)
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()
PNG = _tile()
OUT = os.environ.get("SHOTS_OUT", "./shots"); os.makedirs(OUT, exist_ok=True)
ROAD_SVG = """<svg xmlns='http://www.w3.org/2000/svg' width='1280' height='720'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#9db4c8'/><stop offset='.42' stop-color='#d6dde4'/></linearGradient></defs><rect width='1280' height='720' fill='url(#g)'/><polygon points='0,300 1280,300 1280,720 0,720' fill='#4b4f55'/><polygon points='560,300 720,300 1180,720 100,720' fill='#2f3237'/><polygon points='636,300 644,300 700,720 580,720' fill='#e8c547'/><ellipse cx='520' cy='560' rx='120' ry='46' fill='#17181b'/><ellipse cx='900' cy='470' rx='64' ry='22' fill='#1a1b1e'/></svg>"""
USERS = {
 "citizen": dict(id="u1", email="asha.patil@example.com", displayName="Asha Patil", role="citizen", organizationId=None, organizationName=None),
 "authority": dict(id="u2", email="r.kulkarni@kmc.gov.in", displayName="Ravi Kulkarni", role="authority", organizationId="o1", organizationName="Kolhapur Municipal Corporation"),
 "contractor": dict(id="u3", email="site@shivajiroads.in", displayName="Sunil Jadhav", role="contractor", organizationId="o2", organizationName="Shivaji Road Works"),
 "platform_admin": dict(id="u4", email="admin@roadsight.app", displayName="Priya Deshmukh", role="platform_admin", organizationId=None, organizationName=None),
}
def inc(i, code, title, sev, status, lat, lng, n=1, p=0):
    return dict(id=f"i{i}", incident_code=code, title=title, description=None, severity=sev, status=status, latitude=lat, longitude=lng, authority_organization_id="o1", sighting_count=n, pending_sighting_count=p)
INCIDENTS = [
 inc(1,"RS-0142","Deep pothole near Station Road junction","unassessed","candidate",16.7050,74.2433,3,2),
 inc(2,"RS-0141","Pothole cluster on Tarabai Park road","unassessed","candidate",16.7102,74.2381,2,1),
 inc(3,"RS-0138","Large pothole, Rankala Lake approach","severe","verified",16.6985,74.2297,5,0),
 inc(4,"RS-0133","Surface break at Shahupuri 5th lane","moderate","assigned",16.7011,74.2456,2,0),
 inc(5,"RS-0129","Pothole outside Mahalaxmi temple","moderate","in_progress",16.6987,74.2209,4,0),
 inc(6,"RS-0120","Edge crumbling, Kasba Bawada road","minor","awaiting_verification",16.7254,74.2531,1,0),
 inc(7,"RS-0111","Repeated pothole, Dasara Chowk","severe","reopened",16.7077,74.2380,6,1),
 inc(8,"RS-0098","Pothole on Ring Road service lane","minor","resolved",16.6890,74.2612,2,0),
]
def wo(i,code,inc_i,status,prio,overdue=False,notes=None,ev=0):
    it=INCIDENTS[inc_i-1]
    return dict(id=f"w{i}",work_order_code=code,incident_id=it["id"],status=status,priority=prio,due_at="2026-10-18T10:00:00Z",repair_notes=notes,verification_notes="Patch is uneven at the edge; please re-compact and level." if status=="rework_required" else None,rework_count=1 if status=="rework_required" else 0,is_overdue=overdue,incident_code=it["incident_code"],incident_title=it["title"],incident_severity=it["severity"],incident_status=it["status"],contractor_display_name="Sunil Jadhav",contractor_organization_name="Shivaji Road Works",repair_evidence=[dict(id=f"e{i}{k}",mimeType="image/svg+xml",sizeBytes=1,originalFilename="repair.jpg",uploadedAt="2026-10-14T08:00:00Z",downloadUrl=f"/api/v1/work-orders/w{i}/evidence/e{i}{k}") for k in range(ev)],updated_at="2026-10-14T08:00:00Z")
WORK = [wo(1,"WO-0031",4,"assigned","high"),wo(2,"WO-0030",5,"in_progress","normal",True),wo(3,"WO-0029",6,"repair_submitted","normal",False,"Cold-mix patch compacted, edges sealed.",2),wo(4,"WO-0027",3,"accepted","urgent"),wo(5,"WO-0024",7,"rework_required","high"),wo(6,"WO-0019",8,"verified","low")]
BOARD = dict(role="authority",organizationId="o1",incidents=INCIDENTS,workOrders=WORK,contractors=[dict(id="u3",display_name="Sunil Jadhav",email="site@shivajiroads.in",organization_id="o2",organization_name="Shivaji Road Works")],municipalityOrganizations=[dict(id="o1",name="Kolhapur Municipal Corporation")])
SIGHTINGS = [dict(id=f"s{k}",observed_at="2026-10-14T06:%02d:10Z"%(10+k),media_kind="image",media_mime_type="image/svg+xml",latitude=16.705,longitude=74.2433,location_accuracy_m=9.0,location_source="device_gps",location_observed_at=None,location_provenance=dict(captureWorkflow="live_camera"),detector_confidence=0.81,detection_summary=dict(detectionCount=2,maxConfidence=0.81,boxes=[dict(n="Pothole",c=0.81,b=[400,500,640,620]),dict(n="Pothole",c=0.52,b=[830,440,970,500])],input=dict(width=1280,height=720),model=dict(device="cpu")),match_status="matched_existing",match_reason="Within 12 m and 20 minutes of an existing candidate.",matching_confidence=0.9,review_status="pending",evidence_available=True) for k in range(2)]
NOTIFS = [dict(id="n1",title="Repair submitted",message="WO-0029 was submitted by Shivaji Road Works and is awaiting your verification.",read_at=None,created_at="2026-10-14T07:00:00Z"),dict(id="n2",title="Incident verified",message="RS-0138 was verified as severe by Kolhapur Municipal Corporation.",read_at="2026-10-13T10:00:00Z",created_at="2026-10-13T09:00:00Z")]
HAZ = [dict(id="h1",title="Large pothole",severity="severe",status="verified",latitude=16.7062,longitude=74.2440,updated_at="2026-10-14T00:00:00Z",reviewed=True),dict(id="h2",title="Pothole",severity="moderate",status="assigned",latitude=16.7041,longitude=74.2461,updated_at="2026-10-14T00:00:00Z",reviewed=True),dict(id="h3",title="Candidate",severity="unassessed",status="candidate",latitude=16.7030,longitude=74.2405,updated_at="2026-10-14T00:00:00Z",reviewed=False)]
SYS = dict(counts=dict(users_active=42,users_inactive=3,organizations_active=6,organizations_inactive=0,incidents_total=137,sightings_24h=58,sightings_without_location=4,overdue_work_orders=2),usersByRole=[dict(role="citizen",n=31),dict(role="authority",n=6),dict(role="contractor",n=4),dict(role="platform_admin",n=1)],incidentsByStatus=[dict(status="verified",n=44),dict(status="candidate",n=31),dict(status="resolved",n=38),dict(status="assigned",n=14),dict(status="in_progress",n=10)],workOrdersByStatus=[dict(status="in_progress",n=9),dict(status="assigned",n=6),dict(status="verified",n=29)],ml=dict(status="ok",info=dict(loaded=True,checkpoint_name="best.pt",checkpoint_sha256="4a4aa7e6a3f2f9d51873b933d48fe86e269e97323f14efdf15452ce559e58806",device="cpu",input_color_order="BGR (explicit conversion before Ultralytics predict)",runtime=dict(torch="2.2.2+cpu",ultralytics_version="8.3.63",yolov12_commit="2abab71c0f"))),generatedAt="2026-10-14T08:00:00Z",note="There is no background job queue yet, so there are no failed jobs to list.")
PEOPLE = [dict(id=f"p{k}",email=e,display_name=n,role=r,organization_id=None,organization_name=o,is_active=a,created_at="2026-09-01T00:00:00Z",last_login_at="2026-10-14T05:00:00Z") for k,(n,e,r,o,a) in enumerate([("Ravi Kulkarni","r.kulkarni@kmc.gov.in","authority","Kolhapur Municipal Corporation",True),("Sunil Jadhav","site@shivajiroads.in","contractor","Shivaji Road Works",True),("Asha Patil","asha.patil@example.com","citizen",None,True),("Meera Shah","meera@example.com","citizen",None,False)])]
ORGS = [dict(id="o1",name="Kolhapur Municipal Corporation",organization_type="municipality",is_active=True,created_at="2026-09-01T00:00:00Z"),dict(id="o2",name="Shivaji Road Works",organization_type="contractor",is_active=True,created_at="2026-09-02T00:00:00Z")]
AUDIT = [dict(id=str(100-k),entity_type=t,action=a,details=dict(note="example"),occurred_at="2026-10-14T0%d:00:00Z"%(8-k),actor_display_name="Ravi Kulkarni",actor_role="authority") for k,(t,a) in enumerate([("incident","incident.verified"),("work_order","work_order.assigned"),("user","user.updated")])]

POSTED=[]
MY_ITEMS=[
 dict(id="m1",created_at="2026-10-14T06:12:00Z",media_kind="image",media_original_filename="f1.jpg",latitude=16.7051,longitude=74.2432,location_accuracy_m=9,location_source="device_gps",detector_confidence=0.81,detection_summary=dict(detectionCount=2),review_status="pending",incident_id="i1",incident_status="candidate",incident_code="RS-0142",incident_severity="unassessed",incident_latitude=16.7050,incident_longitude=74.2433,incident_updated_at="2026-10-14T06:12:00Z",authority_name="Kolhapur Municipal Corporation",work_order_status=None),
 dict(id="m2",created_at="2026-10-12T09:40:00Z",media_kind="image",media_original_filename="IMG_4471.jpg",latitude=16.6987,longitude=74.2209,location_accuracy_m=None,location_source="exif",detector_confidence=0.66,detection_summary=dict(detectionCount=1),review_status="verified",incident_id="i5",incident_status="in_progress",incident_code="RS-0129",incident_severity="moderate",incident_latitude=16.6987,incident_longitude=74.2209,incident_updated_at="2026-10-14T08:00:00Z",authority_name="Kolhapur Municipal Corporation",work_order_status="in_progress"),
 dict(id="m3",created_at="2026-10-02T17:05:00Z",media_kind="image",media_original_filename="old.jpg",latitude=16.7254,longitude=74.2531,location_accuracy_m=7,location_source="device_gps",detector_confidence=0.72,detection_summary=dict(detectionCount=1),review_status="verified",incident_id="i6",incident_status="resolved",incident_code="RS-0098",incident_severity="minor",incident_latitude=16.7254,incident_longitude=74.2531,incident_updated_at="2026-10-09T12:00:00Z",authority_name="Kolhapur Municipal Corporation",work_order_status="verified"),
 dict(id="m4",created_at="2026-10-13T10:00:00Z",media_kind="image",media_original_filename="v.jpg",latitude=16.7102,longitude=74.2381,location_accuracy_m=9,location_source="device_gps",detector_confidence=0.7,detection_summary=dict(detectionCount=1),review_status="verified",incident_id="i3",incident_status="assigned",incident_code="RS-0138",incident_severity="severe",incident_latitude=16.7102,incident_longitude=74.2381,incident_updated_at="2026-10-14T09:00:00Z",authority_name="Kolhapur Municipal Corporation",work_order_status="assigned")]
import math
def _circle(lat,lng,r): return [[lng+(r/(111.32*math.cos(lat*math.pi/180)))*math.cos(i*math.pi/36), lat+(r/110.57)*math.sin(i*math.pi/36)] for i in range(73)]
KOL=dict(type="Polygon",coordinates=[_circle(16.705,74.2433,8)]); SAN=dict(type="Polygon",coordinates=[_circle(16.85,74.56,8)])
def handler(role):
    def h(route):
        req = route.request; u = req.url; path = re.sub(r"^https?://[^/]+","",u).split("?")[0]
        def j(o,s=200): route.fulfill(status=s,content_type="application/json",body=json.dumps(o))
        if "tile.openstreetmap.org" in u: return route.fulfill(status=200,content_type="image/png",body=PNG)
        if path=="/api/v1/auth/refresh": return j(dict(message="no session"),401) if role=="none" else j(dict(user=USERS[role],accessToken="tok"))
        if path=="/api/v1/health/ready": return j(dict(status="ok",services=dict(database=dict(status="ok",postgis="3.4.2"),redis=dict(status="ok"),ml_service=dict(status="ok"))))
        if path=="/api/v1/workflows/board":
            b=dict(BOARD,role=role)
            if role=="contractor": b["incidents"]=[]; b["workOrders"]=[w for w in WORK if w["status"] in("assigned","accepted","in_progress","rework_required","repair_submitted")]
            return j(b)
        if re.match(r"/api/v1/incidents/[^/]+/sightings$",path): return j(dict(sightings=SIGHTINGS))
        if "/evidence" in path: return route.fulfill(status=200,content_type="image/svg+xml",body=ROAD_SVG)
        if re.match(r"/api/v1/incidents/[^/]+/audit$",path): return j(dict(items=[]))
        if path=="/api/v1/notifications": return j(dict(items=NOTIFS,unreadCount=1))
        if path=="/api/v1/driver/nearby": return j(dict(hazards=HAZ))
        if path=="/api/v1/jurisdictions/mine": return j(dict(jurisdiction=dict(id="o1",name="Kolhapur Municipal Corporation",label="Kolhapur",source="osm_boundary",area_km2=201.0,geometry=KOL)))
        if path=="/api/v1/jurisdiction/lookup": return j(dict(organization=dict(id="o1",name="Kolhapur Municipal Corporation")))
        if path=="/api/v1/admin/jurisdictions": return j(dict(jurisdictions=[dict(id="o1",name="Kolhapur Municipal Corporation",is_active=True,label="Kolhapur, Maharashtra",source="osm_boundary",has_boundary=True,area_km2=201.0,geometry=KOL,incident_count=8,updated_at=None),dict(id="o3",name="Sangli Municipal Corporation",is_active=True,label=None,source=None,has_boundary=False,area_km2=None,geometry=None,incident_count=0,updated_at=None)],unassignedIncidents=2))
        if path=="/api/v1/admin/unassigned-incidents": return j(dict(incidents=[dict(id="u1",incident_code="RS-0150",title="Pothole near Sangli bypass",status="candidate",latitude=16.86,longitude=74.57,created_at="2026-10-14T00:00:00Z"),dict(id="u2",incident_code="RS-0151",title="Road damage, highway km 14",status="candidate",latitude=17.2,longitude=74.9,created_at="2026-10-14T00:00:00Z")]))
        if path=="/api/v1/admin/system": return j(SYS)
        if path=="/api/v1/admin/people": return j(dict(users=PEOPLE,page=1,limit=20,total=4))
        if path=="/api/v1/admin/organizations": return j(dict(organizations=ORGS))
        if path=="/api/v1/admin/audit": return j(dict(items=AUDIT,nextBefore=None))
        if path=="/api/v1/sightings" and req.method=="POST": return j(dict(error="not_found",message="Cannot POST /api/v1/sightings"),404)
        if path in("/api/v1/sightings/image","/api/v1/sightings/video") and req.method=="POST":
            POSTED.append(path); return j(dict(sighting=dict(id="s-new-1234abcd",location_source="device_gps",latitude=16.705,longitude=74.2433,review_status="pending"),message="Saved"),201)
        if path=="/api/v1/sightings": return j(dict(items=MY_ITEMS,total=len(MY_ITEMS)))
        if path=="/api/v1/recurrence/reviews": return j(dict(reviews=[dict(id="rv1",incident_id="i8",sighting_id="s9",distance_meters=14.2,hours_after_resolution=96.4,incident_code="RS-0098",incident_title="Pothole on Ring Road service lane",severity="minor",incident_status="resolved",latitude=16.689,longitude=74.2612,sighting_observed_at="2026-10-14T05:30:00Z",location_source="device_gps",detector_confidence=0.74)]))
        if path=="/api/v1/detections/camera-frame": return j(dict(request_id="r1",sighting_receipt="rcpt",media_type="image",inference_ms=212,detection_count=2,max_confidence=0.81,detections=[dict(class_id=0,class_name="Pothole",confidence=0.81,bbox_xyxy=dict(x1=400,y1=500,x2=640,y2=620)),dict(class_id=0,class_name="Pothole",confidence=0.52,bbox_xyxy=dict(x1=830,y1=440,x2=970,y2=500))],input=dict(width=1280,height=720),model=dict(device="cpu"),capture_location=dict(status="verified",latitude=16.705,longitude=74.2433,accuracyM=8)))
        return j(dict(),200)
    return h

def run(role, views, tag, size, mobile=False, extra=None):
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--no-sandbox","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"])
        ctx = b.new_context(viewport=size, device_scale_factor=2 if mobile else 1, is_mobile=mobile, has_touch=mobile, permissions=["geolocation","camera"], geolocation=dict(latitude=16.705,longitude=74.2433,accuracy=8), color_scheme=os.environ.get("SCHEME","light"))
        pg = ctx.new_page(); errs=[]
        pg.on("pageerror", lambda e: errs.append(str(e)[:200])); pg.on("console", lambda m: errs.append(m.text[:160]) if m.type=="error" else None)
        pg.route("**/*", lambda r: handler(role)(r) if ("/api/v1/" in r.request.url or "tile.openstreetmap" in r.request.url) else r.continue_())
        pg.goto("http://localhost:5173/"); pg.wait_for_timeout(1800)
        for v in views:
            pg.evaluate(f"location.hash='/{v}'"); pg.wait_for_timeout(3200 if v in("drive","report","queue","home","mine","ops","orders","jobs") else 1300)
            if extra and v in extra: extra[v](pg)
            pg.screenshot(path=f"{OUT}/{role}-{v}-{tag}.png")
        if errs: print(role, "console errors:", list(dict.fromkeys(errs))[:5])
        b.close()
if __name__=="__main__":
    role=sys.argv[1]; views=sys.argv[2].split(","); tag=sys.argv[3]
    mobile = tag.startswith("m"); size = dict(width=390,height=844) if mobile else dict(width=1440,height=900)
    run(role, views, tag, size, mobile)
