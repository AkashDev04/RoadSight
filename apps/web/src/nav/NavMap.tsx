import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
// MapLibre 6 loads its web worker from a URL. Bundlers do not resolve it reliably (route and hazard layers silently never render), so bundle it explicitly.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import type { GeoJSONSource, Map as MlMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./navmap.css";
import type { LngLat } from "./geo";
import type { Pos } from "./usePosition";

/** reviewed = authority-reviewed; candidate = unreviewed AI detection from the community; mine = recorded by you on this trip. */
export type MapHazard = { id: string; lng: number; lat: number; severity: string | null; kind?: "reviewed" | "candidate" | "mine" };
type Props = {
  position: Pos | null; follow: boolean; headingUp: boolean; route: LngLat[] | null; hazards: MapHazard[];
  destination: LngLat | null; onTap: (p: LngLat) => void; onUserMove: () => void;
  /** Click on a hazard/incident marker. */
  onSelect?: (id: string) => void;
  /** Fly to this point (used by review screens). */
  focus?: LngLat | null;
};
maplibregl.setWorkerUrl(workerUrl);

/** Tile source is configurable. The public OSM tile server is for development/low traffic only; use a provider or self-hosted tiles in production. */
const TILE_BASE = import.meta.env.VITE_MAP_TILE_BASE_URL as string | undefined; // legacy variable from the original compose file
const TILE_URL = (import.meta.env.VITE_TILE_URL as string | undefined) ?? (TILE_BASE ? `${TILE_BASE.replace(/\/$/, "")}/{z}/{x}/{y}.png` : "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
const ATTRIBUTION = (import.meta.env.VITE_TILE_ATTRIBUTION as string | undefined) ?? "© OpenStreetMap contributors";
const SEV_COLOR = ["case", ["==", ["get", "kind"], "candidate"], "#7c3aed", ["==", ["get", "kind"], "mine"], "#0e7490",
  ["match", ["get", "severity"], "severe", "#b42318", "moderate", "#b45f06", "minor", "#1f7a56", "#4b525e"]];

export default function NavMap({ position, follow, headingUp, route, hazards, destination, onTap, onUserMove, onSelect, focus }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const user = useRef<Marker | null>(null);
  const dest = useRef<Marker | null>(null);
  const ready = useRef(false);
  const followRef = useRef(follow); followRef.current = follow;
  const centered = useRef(false);
  const fittedKey = useRef("");
  const ctx = useRef({ position, route, focus }); ctx.current = { position, route, focus };
  const queue = useRef<Array<(m: MlMap) => void>>([]);
  const cb = useRef({ onTap, onUserMove, onSelect }); cb.current = { onTap, onUserMove, onSelect };

  useEffect(() => {
    if (!el.current) return;
    const m = new maplibregl.Map({ container: el.current, center: [74.2433, 16.705], zoom: 12, attributionControl: { compact: true },
      style: { version: 8, sources: { osm: { type: "raster", tiles: [TILE_URL], tileSize: 256, attribution: ATTRIBUTION, maxzoom: 19 } }, layers: [{ id: "osm", type: "raster", source: "osm" }] } });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: false }), "top-right");
    m.on("load", () => {
      m.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "route-casing", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#0b3aa6", "line-width": 9 } });
      m.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#3b82f6", "line-width": 5.5 } });
      m.addSource("hazards", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      m.addLayer({ id: "hazards-halo", type: "circle", source: "hazards", paint: { "circle-radius": 13, "circle-color": "#ffffff" } });
      m.addLayer({ id: "hazards", type: "circle", source: "hazards", paint: { "circle-radius": 9, "circle-color": SEV_COLOR as never, "circle-stroke-width": 2, "circle-stroke-color": "#111" } });
      ready.current = true; queue.current.splice(0).forEach((fn) => fn(m));
    });
    m.on("click", (e) => {
      const hit = m.getLayer("hazards") ? m.queryRenderedFeatures(e.point, { layers: ["hazards"] })[0] : undefined;
      if (hit && cb.current.onSelect) { cb.current.onSelect(String(hit.properties?.id)); return; }
      cb.current.onTap([e.lngLat.lng, e.lngLat.lat]);
    });
    m.on("mousemove", (e) => { if (m.getLayer("hazards")) m.getCanvas().style.cursor = m.queryRenderedFeatures(e.point, { layers: ["hazards"] }).length ? "pointer" : ""; });
    m.on("dragstart", () => cb.current.onUserMove());
    const resize = new ResizeObserver(() => m.resize()); resize.observe(el.current);
    return () => { resize.disconnect(); m.remove(); map.current = null; ready.current = false; };
  }, []);

  const whenReady = (fn: (m: MlMap) => void) => { const m = map.current; if (!m) return; if (ready.current) fn(m); else queue.current.push(fn); };

  useEffect(() => whenReady((m) => {
    (m.getSource("route") as GeoJSONSource).setData({ type: "FeatureCollection", features: route ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } }] : [] });
    if (route && route.length > 1 && !followRef.current) { // show the whole route when it is first calculated
      const b = new maplibregl.LngLatBounds(route[0], route[0]); route.forEach((c) => b.extend(c));
      m.fitBounds(b, { padding: { top: 90, bottom: 90, left: 50, right: 50 }, maxZoom: 17, duration: 600 });
      centered.current = true;
    }
  }), [route]);
  useEffect(() => whenReady((m) => {
    (m.getSource("hazards") as GeoJSONSource).setData({ type: "FeatureCollection", features: hazards.map((h) => ({ type: "Feature", properties: { id: h.id, severity: h.severity ?? "none", kind: h.kind ?? "reviewed" }, geometry: { type: "Point", coordinates: [h.lng, h.lat] } })) });
    const c = ctx.current; // overview maps (no position, route or focus): fit all markers when the set changes
    const key = hazards.map((h) => h.id).sort().join(",");
    if (!c.position && !c.route && !c.focus && hazards.length > 0 && key !== fittedKey.current) {
      fittedKey.current = key;
      const b = new maplibregl.LngLatBounds([hazards[0].lng, hazards[0].lat], [hazards[0].lng, hazards[0].lat]); hazards.forEach((h) => b.extend([h.lng, h.lat]));
      m.fitBounds(b, { padding: 70, maxZoom: 15, duration: 0 });
    }
  }), [hazards]);

  useEffect(() => { // dim the basemap in dark mode (markers and route stay vivid)
    const apply = () => {
      const t = document.documentElement.getAttribute("data-theme");
      const dark = t === "dark" || (t !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      whenReady((m) => { if (!m.getLayer("osm")) return; m.setPaintProperty("osm", "raster-brightness-max", dark ? 0.5 : 1); m.setPaintProperty("osm", "raster-saturation", dark ? -0.35 : 0); m.setPaintProperty("osm", "raster-contrast", dark ? 0.12 : 0); });
    };
    apply();
    const mo = new MutationObserver(apply); mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = window.matchMedia("(prefers-color-scheme: dark)"); mq.addEventListener("change", apply);
    return () => { mo.disconnect(); mq.removeEventListener("change", apply); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (focus) whenReady((m) => m.flyTo({ center: focus, zoom: Math.max(m.getZoom(), 16), duration: 600, essential: true })); }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = map.current; if (!m) return;
    dest.current?.remove(); dest.current = destination ? new maplibregl.Marker({ color: "#111" }).setLngLat(destination).addTo(m) : null;
  }, [destination]);

  useEffect(() => {
    const m = map.current; if (!m || !position) return;
    if (!user.current) {
      const node = document.createElement("div");
      node.innerHTML = '<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="15" fill="#fff" stroke="#1d4ed8" stroke-width="2"/><path d="M17 6l7 17-7-4-7 4z" fill="#1d4ed8"/></svg>';
      user.current = new maplibregl.Marker({ element: node, rotationAlignment: "map", pitchAlignment: "map" }).setLngLat([position.lng, position.lat]).addTo(m);
    }
    const marker = user.current;
    marker.setLngLat([position.lng, position.lat]);
    marker.setRotation(headingUp ? 0 : position.heading ?? 0);
    if (!centered.current && !follow) { centered.current = true; m.jumpTo({ center: [position.lng, position.lat], zoom: 15 }); } // first fix: start where the user is
    if (follow) m.easeTo({ center: [position.lng, position.lat], zoom: Math.max(m.getZoom(), 16), bearing: headingUp && position.heading !== null ? position.heading : 0, duration: 700, essential: true });
  }, [position, follow, headingUp]);

  return <div ref={el} className="nv-map" role="application" aria-label="Map" />;
}
