import { useEffect, useState } from "react";
import Icon, { type IconName } from "./components/ui/Icon.tsx";
import { bareButton, C, FONT } from "./components/ui/Shared.tsx";
import { api, useMeta, useSnapshot } from "./lib/api.ts";
import { ago } from "./lib/format.ts";
import { go, type PageId, paths, useView } from "./lib/route.ts";
import { useTheme } from "./lib/theme.ts";
import CasePage, { CaseList } from "./pages/Cases.tsx";
import GraphPage from "./pages/Graph.tsx";
import Lab from "./pages/Lab.tsx";
import MatrixPage from "./pages/Matrix.tsx";
import Observatory from "./pages/Observatory.tsx";
import Overview from "./pages/Overview.tsx";
import ReportPage from "./pages/Report.tsx";
import Research from "./pages/Research.tsx";
import Warning from "./pages/Warning.tsx";
import "./components/s/styles.css";

type NavId = Exclude<PageId, "case" | "report">;

const NAV: { title: string; items: { id: NavId; label: string; icon: IconName; to: string }[] }[] =
  [
    {
      title: "Observe",
      items: [
        { id: "overview", label: "Overview", icon: "overview", to: paths.overview() },
        { id: "observatory", label: "Observatory", icon: "eye", to: paths.observatory() },
        { id: "graph", label: "Dependency graph", icon: "network", to: paths.graph() },
        { id: "matrix", label: "Exposure matrix", icon: "grid", to: paths.matrix() },
        { id: "warning", label: "Early warning", icon: "alerts", to: paths.warning() },
      ],
    },
    {
      title: "Model",
      items: [{ id: "lab", label: "Blast radius lab", icon: "activity", to: paths.lab() }],
    },
    {
      title: "Evidence",
      items: [
        { id: "cases", label: "Case studies", icon: "flag", to: paths.cases() },
        { id: "research", label: "Validation", icon: "check", to: paths.research() },
      ],
    },
  ];

const navOf = (page: PageId): NavId | null =>
  page === "case" ? "cases" : page === "report" ? null : page;

const TITLES: Record<PageId, string> = {
  overview: "Overview",
  observatory: "Observatory",
  graph: "Dependency graph",
  matrix: "Exposure matrix",
  lab: "Blast radius lab",
  cases: "Case studies",
  case: "Case study",
  research: "Validation",
  warning: "Early warning",
  report: "Shared report",
};

export default function App() {
  const view = useView();
  const meta = useMeta().data;
  const snapshot = useSnapshot();
  const [apiUp, setApiUp] = useState<boolean | null>(null);
  const [drawer, setDrawer] = useState(window.innerWidth <= 860);
  const [menuOpen, setMenuOpen] = useState(false);
  const { theme, toggle: toggleTheme } = useTheme();

  useEffect(() => {
    const onResize = () => {
      setDrawer(window.innerWidth <= 860);
      if (window.innerWidth > 860) setMenuOpen(false);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const check = () => api.health().then(setApiUp, () => setApiUp(false));
    void check();
    const t = setInterval(check, 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    document.title = `${TITLES[view.page]} · Stratum`;
  }, [view.page]);

  const active = navOf(view.page);
  const snap = snapshot.data;

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        overflow: "hidden",
        background: C.bg,
        color: C.text,
        fontFamily: FONT,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      <style>{`
        button:not(:disabled):hover{filter:brightness(1.12);}
        button:focus-visible, input:focus-visible, select:focus-visible, a:focus-visible{outline:2px solid ${C.accent};outline-offset:-2px;}
      `}</style>
      {drawer && menuOpen && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
          style={{
            ...bareButton,
            position: "fixed",
            inset: 0,
            background: "var(--scrim)",
            zIndex: 99,
          }}
        />
      )}
      <aside
        style={{
          width: 220,
          flexShrink: 0,
          background: C.side,
          borderRight: `1px solid ${C.border}`,
          display: "flex",
          flexDirection: "column",
          position: drawer ? "fixed" : "relative",
          top: 0,
          bottom: 0,
          left: 0,
          zIndex: 100,
          transform: drawer && !menuOpen ? "translateX(-100%)" : "none",
          transition: "transform .2s ease",
        }}
      >
        <a
          href={paths.overview()}
          onClick={(e) => {
            e.preventDefault();
            go(paths.overview());
            setMenuOpen(false);
          }}
          style={{
            height: 56,
            padding: "0 16px",
            display: "flex",
            alignItems: "center",
            gap: 10,
            borderBottom: `1px solid ${C.border}`,
            textDecoration: "none",
          }}
        >
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 7,
              background: C.accent,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--accent-ink)",
            }}
          >
            <Icon name="layers" size={15} />
          </span>
          <span style={{ fontSize: 15, fontWeight: 600 }}>Stratum</span>
        </a>
        <nav style={{ flex: 1, padding: "10px 8px", overflowY: "auto" }}>
          {NAV.map((group) => (
            <div key={group.title} style={{ marginBottom: 14 }}>
              <div
                style={{ fontSize: 12, color: C.faint, padding: "4px 10px 6px", fontWeight: 500 }}
              >
                {group.title}
              </div>
              {group.items.map((n) => {
                const on = active === n.id;
                return (
                  <a
                    key={n.id}
                    href={n.to}
                    aria-current={on ? "page" : undefined}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey) return;
                      e.preventDefault();
                      go(n.to);
                      setMenuOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 10,
                      height: 34,
                      padding: "0 10px",
                      borderRadius: 7,
                      marginBottom: 2,
                      textDecoration: "none",
                      background: on ? C.card2 : "transparent",
                      color: on ? C.text : C.subtle,
                      fontSize: 13,
                      fontWeight: on ? 500 : 400,
                    }}
                  >
                    <Icon
                      name={n.icon}
                      size={17}
                      style={{ color: on ? C.accent : "currentColor" }}
                    />
                    {n.label}
                  </a>
                );
              })}
            </div>
          ))}
        </nav>
        <div
          style={{
            borderTop: `1px solid ${C.border}`,
            padding: "12px 16px",
            fontSize: 12,
            color: C.faint,
            lineHeight: 1.5,
          }}
        >
          <span style={{ color: apiUp ? C.green : apiUp === false ? C.red : C.faint }}>●</span>{" "}
          {meta?.network ?? "Connecting…"}
          <br />
          {apiUp === false ? "API unreachable" : "No sign-in · public data only"}
        </div>
      </aside>

      <div
        style={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          minWidth: 0,
        }}
      >
        <header
          style={{
            height: 56,
            padding: drawer ? "0 12px" : "0 24px",
            borderBottom: `1px solid ${C.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            {drawer && (
              <button
                type="button"
                aria-label="Open menu"
                onClick={() => setMenuOpen(true)}
                style={{ ...bareButton, color: C.muted, display: "flex" }}
              >
                <Icon name="menu" size={20} />
              </button>
            )}
            <h1 style={{ fontSize: 16, fontWeight: 600, whiteSpace: "nowrap" }}>
              {TITLES[view.page]}
            </h1>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            {snap && !drawer && (
              <span
                title={`Snapshot ${snap.id}\nhash ${snap.hash}\nobserved ${snap.createdAt}`}
                style={{
                  fontSize: 12,
                  color: C.subtle,
                  border: `1px solid ${C.border}`,
                  borderRadius: 6,
                  padding: "3px 8px",
                  whiteSpace: "nowrap",
                }}
              >
                Snapshot {snap.hash.slice(0, 8)} · observed {ago(snap.createdAt)}
              </span>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "light" ? "Switch to dark mode" : "Switch to light mode"}
              title={theme === "light" ? "Dark mode" : "Light mode"}
              style={{
                ...bareButton,
                width: 32,
                height: 32,
                borderRadius: 8,
                border: `1px solid ${C.border}`,
                color: C.muted,
                display: "grid",
                placeItems: "center",
              }}
            >
              <Icon name={theme === "light" ? "moon" : "sun"} size={16} />
            </button>
          </div>
        </header>

        <main
          id="s-scroll"
          style={{ flex: 1, overflowY: "auto", padding: drawer ? "16px 12px" : "20px 24px" }}
        >
          {apiUp === false && (
            <div className="k-note error" style={{ marginBottom: 16 }}>
              Stratum's API is unreachable. Retrying every 30 seconds.
            </div>
          )}
          {view.page === "overview" && <Overview />}
          {view.page === "observatory" && <Observatory />}
          {view.page === "graph" && <GraphPage />}
          {view.page === "matrix" && <MatrixPage />}
          {view.page === "lab" && <Lab />}
          {view.page === "cases" && <CaseList />}
          {view.page === "case" && <CasePage key={view.id} id={view.id} />}
          {view.page === "research" && <Research />}
          {view.page === "warning" && <Warning />}
          {view.page === "report" && <ReportPage key={view.id} id={view.id} />}
        </main>

        <footer
          style={{
            flexShrink: 0,
            padding: drawer ? "8px 12px" : "10px 24px",
            borderTop: `1px solid ${C.border2}`,
            fontSize: 12,
            color: C.faint,
            display: "flex",
            gap: 16,
            flexWrap: "wrap",
            justifyContent: "space-between",
          }}
        >
          <span>
            Data provided by{" "}
            <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
              CoinGecko
            </a>{" "}
            · On-chain data provided by{" "}
            <a href="https://www.geckoterminal.com" target="_blank" rel="noopener noreferrer">
              GeckoTerminal
            </a>{" "}
            · holders from Helius · quotes from Jupiter{meta && ` · ${meta.model}`}
          </span>
          <span>Research tool. Conditional scenarios, not forecasts or financial advice.</span>
        </footer>
      </div>
    </div>
  );
}
