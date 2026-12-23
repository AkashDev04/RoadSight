import json, sys, time, urllib.request, subprocess
from playwright.sync_api import sync_playwright
API="http://127.0.0.1:4210"
def api(path, method="GET", body=None, token=None):
    req=urllib.request.Request(API+path, method=method, data=json.dumps(body).encode() if body is not None else None, headers={"Content-Type":"application/json", **({"Authorization":f"Bearer {token}"} if token else {})})
    try:
        with urllib.request.urlopen(req) as r: return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e: return {"_status":e.code, **json.loads(e.read() or b"{}")}
admin=api("/api/v1/auth/login","POST",{"email":"admin@example.com","password":"admin-pass-123"})["accessToken"]
org=api("/api/v1/admin/organizations","POST",{"name":"Kolhapur Municipal Corporation","organizationType":"municipality"},admin)["organization"]["id"]
print("boundary:", api(f"/api/v1/admin/jurisdictions/{org}","PUT",{"mode":"circle","circle":{"lat":16.705,"lng":74.2433,"radiusKm":8}},admin).get("message"))
print("authority:", api("/api/v1/admin/users","POST",{"email":"officer@kmc.gov.in","displayName":"Ravi Kulkarni","password":"officer-pass","role":"authority","organizationId":org},admin).get("user",{}).get("email"))
res={}
with sync_playwright() as p:
    b=p.chromium.launch(args=["--no-sandbox","--use-gl=swiftshader","--enable-unsafe-swiftshader","--use-fake-device-for-media-stream","--use-fake-ui-for-media-stream"])
    def ctx(): return b.new_context(viewport=dict(width=1440,height=900), permissions=["geolocation","camera"], geolocation=dict(latitude=16.705,longitude=74.2433,accuracy=8))
    # ---- citizen: sign up with an 8-character password, detect with the camera, auto-save
    c=ctx(); pg=c.new_page(); errs=[]; pg.on("pageerror", lambda e: errs.append(str(e)[:160]))
    pg.goto("http://localhost:5173/"); pg.wait_for_timeout(1500)
    pg.click("text=Create account"); pg.fill("input[autocomplete=name]","Asha Patil"); pg.fill("input[type=email]","asha@example.com"); pg.fill("input[autocomplete=new-password]","eightchr"); pg.click("button.auth-submit"); pg.wait_for_selector("text=Overview", timeout=15000)
    res["registered_with_8_char_password"]=True
    pg.evaluate("location.hash='/report'"); pg.wait_for_timeout(1200); pg.click("text=Start camera"); pg.wait_for_timeout(1500)
    pg.check("text=I agree that RoadSight stores detected frames"); pg.check("text=Save detected potholes automatically"); pg.click("text=Start detecting")
    pg.wait_for_function("document.querySelector('.as-stats')?.innerText.includes('Saved 1')", timeout=25000)
    res["auto_saved"]=pg.inner_text(".as-stats")[:60]
    pg.evaluate("location.hash='/mine'"); pg.wait_for_timeout(1500); res["citizen_status_text"]=pg.inner_text(".ct-now").strip() if pg.query_selector(".ct-now") else "n/a"
    pg.screenshot(path="./shots/e2e-citizen-mine.png"); c.close()
    # ---- authority: sign in, see the incident, verify as severe
    c2=ctx(); pa=c2.new_page(); pa.goto("http://localhost:5173/"); pa.wait_for_timeout(1500)
    pa.fill("input[type=email]","officer@kmc.gov.in"); pa.fill("input[autocomplete=current-password]","officer-pass"); pa.click("button.auth-submit"); pa.wait_for_selector("text=Overview", timeout=15000)
    pa.evaluate("location.hash='/queue'"); pa.wait_for_selector(".wf-item", timeout=10000); res["authority_sees_incidents"]=len(pa.query_selector_all(".wf-item"))
    pa.click(".wf-item"); pa.wait_for_selector("text=Official severity", timeout=10000); pa.wait_for_timeout(1500)
    pa.screenshot(path="./shots/e2e-authority-review.png")
    pa.select_option(".wf-decide select", "severe"); pa.click("text=Verify hazard"); pa.wait_for_selector("text=Incident verified", timeout=10000); res["authority_verified"]=True; c2.close()
    # ---- citizen again: status moved forward + notification
    c3=ctx(); pc=c3.new_page(); pc.goto("http://localhost:5173/"); pc.wait_for_timeout(1200)
    pc.fill("input[type=email]","asha@example.com"); pc.fill("input[autocomplete=current-password]","eightchr"); pc.click("button.auth-submit"); pc.wait_for_selector("text=Overview", timeout=15000)
    pc.evaluate("location.hash='/mine'"); pc.wait_for_timeout(2000); res["citizen_status_after_verify"]=pc.inner_text(".ct-now").strip()
    pc.evaluate("location.hash='/inbox'"); pc.wait_for_timeout(1500); res["citizen_inbox_has_verified_notice"]="Your report was verified" in pc.inner_text(".rs-main")
    pc.screenshot(path="./shots/e2e-citizen-after.png"); c3.close()
    print("errors:", errs[:3]); b.close()
print(json.dumps(res, indent=1))
