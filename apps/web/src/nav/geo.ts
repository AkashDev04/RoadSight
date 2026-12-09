export type LngLat = [number, number];
export type Route = { coords: LngLat[]; cum: number[]; total: number };
const R = 6_371_000, rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1]), dLng = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
export function bearingDeg(a: LngLat, b: LngLat): number {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}
export function buildRoute(coords: LngLat[]): Route {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineM(coords[i - 1], coords[i]));
  return { coords, cum, total: cum[cum.length - 1] };
}
export type Projection = { alongM: number; offsetM: number; segment: number };

/** Nearest point on the polyline (local flat-earth approximation, accurate at city scale). */
export function project(route: Route, p: LngLat): Projection {
  const kx = 111_320 * Math.cos(rad(p[1])), ky = 110_540;
  let best: Projection = { alongM: 0, offsetM: Infinity, segment: 0 };
  for (let i = 0; i < route.coords.length - 1; i++) {
    const ax = (route.coords[i][0] - p[0]) * kx, ay = (route.coords[i][1] - p[1]) * ky;
    const bx = (route.coords[i + 1][0] - p[0]) * kx, by = (route.coords[i + 1][1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.offsetM) best = { offsetM: off, segment: i, alongM: route.cum[i] + t * (route.cum[i + 1] - route.cum[i]) };
  }
  return best;
}
/** Remaining polyline from `alongM`, thinned to at most `maxPoints` for corridor queries. */
export function remainingLine(route: Route, alongM: number, maxPoints = 1500): LngLat[] {
  let i = route.cum.findIndex((c) => c > alongM); if (i < 0) i = route.coords.length - 1;
  const pts = route.coords.slice(i);
  if (pts.length <= maxPoints) return pts.length >= 2 ? pts : route.coords.slice(-2);
  const stride = Math.ceil(pts.length / maxPoints), out = pts.filter((_, k) => k % stride === 0);
  if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out;
}
