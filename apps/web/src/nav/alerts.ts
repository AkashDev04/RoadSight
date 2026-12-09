export type Severity = "severe" | "moderate" | "minor" | null;
export type HazardAhead = { id: string; severity: Severity; status: string; distanceAheadM: number; reviewed?: boolean };
/** severe = authority-assessed severe; all = + moderate; candidates = + unreviewed AI detections ("possible pothole"). */
export type VoiceMode = "off" | "severe" | "all" | "candidates";
export type AlertOutput = { speak: string | null; visible: HazardAhead[] };

const STAGES: Record<"severe" | "moderate" | "candidate", number[]> = { severe: [400, 120], moderate: [250], candidate: [200] };
const VISIBLE_M = 800, COOLDOWN_MS = 5000;
const roundSay = (m: number) => `${m >= 300 ? Math.round(m / 100) * 100 : Math.max(50, Math.round(m / 50) * 50)} metres`;

/**
 * Speaks each hazard at most once per stage, never twice for jitter, and groups simultaneous alerts.
 * Only authority-reviewed hazards reach this class (server-side filter); detector confidence is never used.
 */
export class HazardAlertEngine {
  private stageDone = new Map<string, number>(); // id -> stages already announced
  private lastSpokenAt = -Infinity;
  constructor(public voice: VoiceMode = "severe") {}
  reset() { this.stageDone.clear(); this.lastSpokenAt = -Infinity; }

  evaluate(hazards: HazardAhead[], nowMs: number): AlertOutput {
    const ahead = hazards.filter((h) => h.distanceAheadM > 0).sort((a, b) => a.distanceAheadM - b.distanceAheadM);
    const aheadIds = new Set(hazards.filter((h) => h.distanceAheadM > -30).map((h) => h.id));
    for (const id of [...this.stageDone.keys()]) if (!aheadIds.has(id)) this.stageDone.delete(id); // passed
    const visible = ahead.filter((h) => h.distanceAheadM <= VISIBLE_M);
    if (this.voice === "off" || nowMs - this.lastSpokenAt < COOLDOWN_MS) return { speak: null, visible };

    const due: HazardAhead[] = [];
    for (const h of ahead) {
      const wide = this.voice === "all" || this.voice === "candidates";
      const kind = h.reviewed === false ? (this.voice === "candidates" ? "candidate" : null) : h.severity === "severe" ? "severe" : h.severity === "moderate" && wide ? "moderate" : null;
      if (!kind) continue;
      const stages = STAGES[kind], done = this.stageDone.get(h.id) ?? 0;
      let stage = stages.findIndex((t, i) => i >= done && h.distanceAheadM <= t);
      if (stage < 0) continue;
      while (stage + 1 < stages.length && h.distanceAheadM <= stages[stage + 1]) stage++; // skip stages already passed
      this.stageDone.set(h.id, stage + 1); due.push(h);
    }
    if (due.length === 0) return { speak: null, visible };
    this.lastSpokenAt = nowMs;
    const n = due[0];
    const label = (h: HazardAhead) => (h.reviewed === false ? "Possible pothole" : h.severity === "severe" ? "Severe pothole" : "Pothole");
    const speak = due.length === 1 ? `${label(n)} ahead in ${roundSay(n.distanceAheadM)}.` : `${due.length} potholes ahead. Nearest in ${roundSay(n.distanceAheadM)}.`;
    return { speak, visible };
  }
}
