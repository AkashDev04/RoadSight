import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
export const greeting = () => { const h = new Date().getHours(); return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };

export function Kpi({ label, value, hint, tone, onClick }: { label: string; value: ReactNode; hint?: string; tone?: "warn" | "bad" | "good"; onClick?: () => void }) {
  const body = <><small>{label}</small><b>{value}</b>{hint && <span>{hint}</span>}</>;
  return onClick ? <button type="button" className="kpi" data-tone={tone} onClick={onClick}>{body}</button> : <div className="kpi" data-tone={tone}>{body}</div>;
}
export function EmptyState({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return <div className="empty"><div className="ic"><Icon size={24} aria-hidden="true" /></div><b>{title}</b>{text && <p>{text}</p>}{action}</div>;
}
