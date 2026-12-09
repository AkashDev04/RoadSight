/** Declares "off route" only after repeated, accuracy-aware misses, then rate-limits reroutes. */
export class OffRouteDetector {
  private misses = 0; private lastRerouteAt = -Infinity;
  constructor(private readonly confirmSamples = 3, private readonly cooldownMs = 15_000) {}
  threshold(accuracyM: number) { return Math.max(35, 1.5 * (Number.isFinite(accuracyM) ? accuracyM : 0)); }
  update(offsetM: number, accuracyM: number, nowMs: number): boolean {
    if (offsetM <= this.threshold(accuracyM)) { this.misses = 0; return false; }
    this.misses++;
    if (this.misses >= this.confirmSamples && nowMs - this.lastRerouteAt >= this.cooldownMs) { this.lastRerouteAt = nowMs; this.misses = 0; return true; }
    return false;
  }
  reset() { this.misses = 0; }
}
