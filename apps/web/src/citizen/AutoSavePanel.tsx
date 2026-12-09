import type { useAutoSave } from "./useAutoSave";
type Auto = ReturnType<typeof useAutoSave>;
const when = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

export default function AutoSavePanel({ auto, compact = false }: { auto: Auto; compact?: boolean }) {
  const { counts, skipped } = auto;
  return (
    <section className="as" aria-label="Automatic saving">
      <h3 className="as-title">Automatic saving</h3>
      <label className="as-row"><input type="checkbox" checked={auto.consent} onChange={(e) => { auto.setConsent(e.target.checked); if (!e.target.checked) auto.setEnabled(false); }} />
        <span>I agree that RoadSight stores detected frames as evidence together with my current GPS location.</span></label>
      <label className="as-row"><input type="checkbox" checked={auto.enabled && auto.consent} disabled={!auto.consent} onChange={(e) => auto.setEnabled(e.target.checked)} />
        <span><b>Save detected potholes automatically</b> (only frames with a fresh, accurate GPS fix are saved)</span></label>
      {!compact && <label className="as-row as-col">Minimum confidence to auto-save: <b>{Math.round(auto.minConfidence * 100)}%</b>
        <input type="range" min={0.25} max={0.9} step={0.05} value={auto.minConfidence} onChange={(e) => auto.setMinConfidence(Number(e.target.value))} /></label>}
      <p className="as-stats" role="status">Saved <b>{counts.saved}</b>{counts.saving > 0 && <> · Saving {counts.saving}</>}{counts.failed > 0 && <> · <span className="as-bad">Failed {counts.failed}</span> <button type="button" onClick={auto.retryFailed}>Retry</button></>}{counts.skippedNoGps > 0 && <> · Skipped (no GPS) {counts.skippedNoGps}</>}{skipped.duplicate > 0 && <> · Duplicates ignored {skipped.duplicate}</>}</p>
      {!compact && auto.records.slice(0, 5).map((r) => <p key={r.id} className="as-rec">{when(r.at)} · {Math.round(r.confidence * 100)}% · {r.lat.toFixed(5)}, {r.lng.toFixed(5)} · <b className={`as-${r.state}`}>{r.state}</b>{r.message ? ` – ${r.message}` : ""}</p>)}
    </section>
  );
}
