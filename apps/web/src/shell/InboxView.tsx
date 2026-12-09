import { useCallback, useEffect, useState } from "react";
import { call, post, when } from "../workflow/common";
type N = { id: string; title: string; message: string; read_at: string | null; created_at: string };

export default function InboxView({ accessToken }: { accessToken: string }) {
  const [items, setItems] = useState<N[] | null>(null); const [error, setError] = useState("");
  const load = useCallback(() => call<{ items: N[] }>("/api/v1/notifications?limit=50", accessToken).then((d) => { setItems(d.items); setError(""); }).catch((e) => setError(e.message)), [accessToken]);
  useEffect(() => { void load(); }, [load]);
  if (items === null && !error) return <div className="rs-skeleton" role="status" aria-label="Loading notifications" />;
  return (
    <div className="wf" style={{ maxWidth: 720 }}>
      {error && <p className="wf-err" role="alert">{error}</p>}
      {items?.length === 0 && <div className="wf-empty">No notifications yet.</div>}
      {items?.map((n) => (
        <article key={n.id} className="wf-card" style={n.read_at ? { opacity: 0.7 } : undefined}>
          <div className="wf-row"><h3>{n.title}</h3><span className="wf-note">{when(n.created_at)}</span></div>
          <p className="wf-note" style={{ color: "var(--rs-ink)" }}>{n.message}</p>
          {!n.read_at && <div className="wf-actions"><button type="button" className="wf-btn" onClick={() => void post(`/api/v1/notifications/${n.id}/read`, accessToken, {}).then(load).catch((e) => setError(e.message))}>Mark as read</button></div>}
        </article>))}
    </div>
  );
}
