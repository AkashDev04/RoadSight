import type { Route } from "./geo";
export type Step = { type: string; modifier: string | null; name: string; distanceM: number; durationS: number; location: [number, number]; roundaboutExit: number | null };

const DIR: Record<string, string> = { left: "left", right: "right", "slight left": "slightly left", "slight right": "slightly right", "sharp left": "sharp left", "sharp right": "sharp right", straight: "straight", uturn: "around (U-turn)" };
const ordinal = (n: number) => ["", "first", "second", "third", "fourth", "fifth", "sixth"][n] ?? `${n}th`;

export function instructionFor(step: Step): string {
  const onto = step.name ? ` onto ${step.name}` : "";
  const dir = step.modifier ? DIR[step.modifier] ?? step.modifier : "";
  switch (step.type) {
    case "depart": return step.name ? `Head out on ${step.name}` : "Start driving";
    case "arrive": return "You have arrived";
    case "roundabout": case "rotary": case "roundabout turn":
      return step.roundaboutExit ? `At the roundabout take the ${ordinal(step.roundaboutExit)} exit${onto}` : `Enter the roundabout${onto}`;
    case "exit roundabout": case "exit rotary": return `Exit the roundabout${onto}`;
    case "merge": return `Merge ${dir || "ahead"}${onto}`;
    case "fork": return `Keep ${dir || "straight"} at the fork${onto}`;
    case "on ramp": case "off ramp": return `Take the ramp${dir ? ` ${dir}` : ""}${onto}`;
    case "end of road": return `At the end of the road turn ${dir || "ahead"}${onto}`;
    case "continue": case "new name": return step.modifier === "straight" || !step.modifier ? `Continue${onto}` : `Continue ${dir}${onto}`;
    default: return step.modifier === "uturn" ? "Make a U-turn" : `Turn ${dir || "ahead"}${onto}`;
  }
}
export function formatDistance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10_000 ? 0 : 1)} km`;
  return `${m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`;
}
export function formatDuration(s: number): string {
  const min = Math.max(1, Math.round(s / 60));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}
export type Guidance = { stepIndex: number; next: Step | null; distanceToNextM: number; remainingM: number; remainingS: number; arrived: boolean };

/** Step i's maneuver is at its start; its distance runs to step i+1's maneuver. Scale step sums to geometry length. */
export function guidanceAt(route: Route, steps: Step[], durationS: number, alongM: number): Guidance {
  const sum = steps.reduce((a, s) => a + s.distanceM, 0) || 1, k = route.total / sum;
  let acc = 0, idx = 0;
  for (let i = 0; i < steps.length; i++) { const end = acc + steps[i].distanceM * k; if (alongM < end || i === steps.length - 1) { idx = i; acc = end; break; } acc = end; }
  const remainingM = Math.max(0, route.total - alongM);
  return { stepIndex: idx, next: steps[idx + 1] ?? null, distanceToNextM: Math.max(0, acc - alongM), remainingM,
    remainingS: route.total > 0 ? durationS * (remainingM / route.total) : 0, arrived: remainingM < 25 };
}
