# Scans every role's key screens at 11 window sizes (320 to 1920 px) for horizontal overflow and text spilling out of its box.
# Usage: start `npm run dev` in frontend/, then `python tools/ui-harness/overflow_scan.py`
import sys, json, re; import os; sys.path.insert(0, os.path.dirname(__file__))
import shots
from playwright.sync_api import sync_playwright
JS = """() => {
  const vw = document.documentElement.clientWidth, out = [];
  if (document.documentElement.scrollWidth > vw + 1) out.push('PAGE scrollWidth ' + document.documentElement.scrollWidth + ' > ' + vw);
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('.maplibregl-map,svg,video,canvas,.rs-skeleton')) continue;
    const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
    if (r.right > vw + 2 && !el.closest('[aria-hidden="true"]') && cs.position !== 'fixed') out.push('RIGHT-EDGE ' + el.tagName + '.' + String(el.className).slice(0,40) + ' right=' + Math.round(r.right));
    if (el.children.length === 0 && el.textContent.trim() && el.scrollWidth > el.clientWidth + 2 && ['visible'].includes(cs.overflowX) && cs.display !== 'inline') out.push('TEXT-OVERFLOW ' + el.tagName + '.' + String(el.className).slice(0,40) + ' "' + el.textContent.trim().slice(0,30) + '"');
  }
  return [...new Set(out)].slice(0, 6);
}"""
sizes=[(1920,1080),(1536,864),(1366,768),(1280,720),(1093,614),(1024,768),(900,700),(768,1024),(390,844),(360,740),(320,640)]
plan=[("none",["home"]),("citizen",["home","report","drive","mine"]),("authority",["home","queue","orders"]),("contractor",["home","jobs"]),("platform_admin",["home","ops"])]
bad=0
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader","--no-sandbox"])
    for role,views in plan:
        for (w,h) in sizes:
            ctx=b.new_context(viewport=dict(width=w,height=h), permissions=["geolocation"], geolocation=dict(latitude=16.705,longitude=74.2433,accuracy=8))
            pg=ctx.new_page(); hd=shots.handler(role)
            pg.route("**/*", lambda r, hd=hd: hd(r) if ("/api/v1/" in r.request.url or "tile.openstreetmap" in r.request.url) else r.continue_()) if False else None
            def mk(hd): return lambda r: hd(r) if ("/api/v1/" in r.request.url or "tile.openstreetmap" in r.request.url) else r.continue_()
            pg.route("**/*", mk(hd))
            pg.goto("http://localhost:5173/"); pg.wait_for_timeout(1200)
            for v in views:
                pg.evaluate(f"location.hash='/{v}'"); pg.wait_for_timeout(900)
                found=pg.evaluate(JS)
                if found: bad+=1; print(f"{role}/{v} @{w}x{h}:", found[:3])
            ctx.close()
    b.close()
print("screens with overflow:", bad)
