import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "stratum.theme";

/** The saved choice, else the system's. Read before the first render so the page never flashes. */
export function initialTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Storage can be blocked; the system preference still works.
  }
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export const applyTheme = (t: Theme) => {
  document.documentElement.dataset.theme = t;
};

export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "dark",
  );
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);
  const toggle = useCallback(() => {
    setTheme((t) => {
      const next = t === "light" ? "dark" : "light";
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Not saved; the choice still applies until reload.
      }
      return next;
    });
  }, []);
  return { theme, toggle };
}
