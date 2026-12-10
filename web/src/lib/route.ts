import { useSyncExternalStore } from "react";

/** Every page is public; there is no sign-in. */
export type View =
  | { page: "overview" }
  | { page: "observatory" }
  | { page: "graph" }
  | { page: "lab" }
  | { page: "matrix" }
  | { page: "cases" }
  | { page: "case"; id: string }
  | { page: "research" }
  | { page: "warning" }
  | { page: "report"; id: string };

export type PageId = View["page"];

const VIEWS: [RegExp, (m: RegExpMatchArray) => View][] = [
  [/^\/observatory$/, () => ({ page: "observatory" })],
  [/^\/graph$/, () => ({ page: "graph" })],
  [/^\/lab$/, () => ({ page: "lab" })],
  [/^\/matrix$/, () => ({ page: "matrix" })],
  [/^\/cases$/, () => ({ page: "cases" })],
  [/^\/cases\/([a-z0-9-]{3,80})$/, (m) => ({ page: "case", id: m[1] ?? "" })],
  [/^\/research$/, () => ({ page: "research" })],
  [/^\/warning$/, () => ({ page: "warning" })],
  [/^\/reports\/([0-9a-f-]{36})$/, (m) => ({ page: "report", id: m[1] ?? "" })],
];

const clean = () => window.location.pathname.replace(/\/+$/, "") || "/";

function currentView(): View {
  const path = clean();
  for (const [re, build] of VIEWS) {
    const m = path.match(re);
    if (m) return build(m);
  }
  return { page: "overview" };
}

let snapshot = { key: "", view: currentView() };
function read() {
  const key = window.location.pathname + window.location.search;
  // useSyncExternalStore needs the same object until the URL actually changes.
  if (key !== snapshot.key) snapshot = { key, view: currentView() };
  return snapshot;
}

const listeners = new Set<() => void>();
window.addEventListener("popstate", () => {
  for (const l of listeners) l();
});
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function go(url: string, options: { replace?: boolean; keepScroll?: boolean } = {}): void {
  if (options.replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
  if (!options.keepScroll) document.getElementById("s-scroll")?.scrollTo(0, 0);
  for (const l of listeners) l();
}

export function useView(): View {
  return useSyncExternalStore(subscribe, read).view;
}

export function useQuery(): URLSearchParams {
  const key = useSyncExternalStore(subscribe, read).key;
  return new URLSearchParams(key.includes("?") ? key.slice(key.indexOf("?")) : "");
}

export const paths = {
  overview: () => "/",
  observatory: () => "/observatory",
  graph: (focus?: string) => `/graph${focus ? `?focus=${focus}` : ""}`,
  lab: (q = "") => `/lab${q ? `?${q}` : ""}`,
  matrix: () => "/matrix",
  cases: () => "/cases",
  case: (id: string) => `/cases/${id}`,
  research: () => "/research",
  warning: (alert?: string) => `/warning${alert ? `?alert=${alert}` : ""}`,
  report: (id: string) => `/reports/${id}`,
};

/** Click handler for in-app links that keeps modifier clicks (new tab) working. */
export function linkTo(url: string) {
  return (e: { preventDefault(): void; metaKey: boolean; ctrlKey: boolean; button: number }) => {
    if (e.metaKey || e.ctrlKey || e.button !== 0) return;
    e.preventDefault();
    go(url);
  };
}
