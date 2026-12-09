import { useCallback, useEffect, useState } from "react";
export type Theme = "system" | "light" | "dark";
const read = (): Theme => { try { const t = localStorage.getItem("rs-theme"); return t === "dark" || t === "light" ? t : "system"; } catch { return "system"; } };

/** Persists the choice and sets data-theme on <html>; "system" follows the OS. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", theme);
    try { if (theme === "system") localStorage.removeItem("rs-theme"); else localStorage.setItem("rs-theme", theme); } catch { /* storage unavailable */ }
  }, [theme]);
  const cycle = useCallback(() => setTheme((t) => (t === "system" ? "light" : t === "light" ? "dark" : "system")), []);
  return { theme, cycle };
}
