import { type ReactNode, useState } from "react";
import { ago, short } from "../../lib/format.ts";

// Stable colour per mint so a token looks the same in every table, chart and graph.
const PALETTE = [
  "#f97316",
  "#58a6ff",
  "#d4a72c",
  "#a78bfa",
  "#22d3ee",
  "#e879f9",
  "#94a3b8",
  "#fb923c",
];
export function tokenColor(mint: string): string {
  let h = 0;
  for (let i = 0; i < mint.length; i++) h = (h * 31 + mint.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length] ?? "#f97316";
}

export function Sym(props: { mint: string; symbol: string; label?: string; sub?: ReactNode }) {
  const initials = props.symbol
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="k-sym">
      <div className="k-sym-dot" style={{ background: tokenColor(props.mint) }}>
        {initials || "?"}
      </div>
      <div style={{ minWidth: 0 }}>
        <b>{props.label ?? props.symbol}</b>
        {props.sub !== undefined && (
          <div>
            <span>{props.sub}</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function Stat(props: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: string;
}) {
  return (
    <div className="k-stat">
      <div className="k-stat-label">{props.label}</div>
      <strong className={props.tone}>{props.value}</strong>
      {props.sub !== undefined && <small>{props.sub}</small>}
    </div>
  );
}

export function Panel(props: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
}) {
  return (
    <section className="k-panel">
      <div className="k-panel-head">
        <div>
          <h3>{props.title}</h3>
          {props.hint !== undefined && <p>{props.hint}</p>}
        </div>
        {props.action}
      </div>
      {props.flush ? props.children : <div className="k-panel-body">{props.children}</div>}
    </section>
  );
}

/** Observed facts (chain, market) vs model output: they must never look alike. */
export const Observed = () => <span className="k-tag observed">Observed</span>;
export const Scenario = ({ children = "Scenario" }: { children?: ReactNode }) => (
  <span className="k-tag scenario">{children}</span>
);

export function Note({
  tone,
  children,
}: {
  tone?: "warn" | "error" | "model";
  children: ReactNode;
}) {
  return <div className={`k-note ${tone ?? ""}`}>{children}</div>;
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <Note tone="error">
      <div style={{ flex: 1 }}>{message}</div>
      {retry && (
        <button type="button" className="k-btn sm" onClick={retry}>
          Retry
        </button>
      )}
    </Note>
  );
}

export function Skeleton({ h = 16, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="k-skel" style={{ height: h, width: w }} />;
}

export function PageSkeleton() {
  return (
    <div className="k-grid">
      <Skeleton h={28} w={280} />
      <Skeleton h={78} />
      <div className="k-grid k-cols-main">
        <Skeleton h={360} />
        <Skeleton h={360} />
      </div>
    </div>
  );
}

export function Copy({ text, label = "copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="k-copy"
      title={text}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      {done ? "copied" : label}
    </button>
  );
}

export function Address({ value, n = 4 }: { value: string; n?: number }) {
  return (
    <span className="num" title={value}>
      {short(value, n)}
      <Copy text={value} />
    </span>
  );
}

const SOURCE_NAMES: Record<string, string> = {
  coingecko: "CoinGecko",
  helius: "Helius",
  jupiter: "Jupiter",
};

export interface SourceStamp {
  source: string;
  endpoint: string;
  fetchedAt: string;
  isFixture: boolean;
}

/** Where a number came from and when: shown next to every block of market or chain data. */
export function Sources({ items }: { items: SourceStamp[] }) {
  const latest = new Map<string, SourceStamp>();
  for (const p of items) {
    const prev = latest.get(p.source);
    if (!prev || p.fetchedAt > prev.fetchedAt) latest.set(p.source, p);
  }
  return (
    <span className="k-legend">
      {[...latest.values()].map((p) => (
        <span key={p.source} title={`${p.endpoint} · fetched ${p.fetchedAt}`}>
          {p.isFixture ? <span className="k-tag warn">Fixture</span> : <Observed />}
          {SOURCE_NAMES[p.source] ?? p.source} · {ago(p.fetchedAt)}
        </span>
      ))}
    </span>
  );
}

export function Bar({ value, max, color }: { value: number; max: number; color?: string }) {
  const w = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <div className="k-bar">
      <i style={{ width: `${w * 100}%`, background: color }} />
    </div>
  );
}
