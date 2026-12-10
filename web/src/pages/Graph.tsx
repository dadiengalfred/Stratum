import { useMemo, useState } from "react";
import {
  Address,
  ErrorState,
  Observed,
  PageSkeleton,
  Panel,
  tokenColor,
} from "../components/s/kit.tsx";
import { api, useLoad } from "../lib/api.ts";
import { usdCompact } from "../lib/format.ts";
import { linkTo, paths, useQuery } from "../lib/route.ts";
import type { Graph, GraphEdge, GraphNode } from "../lib/schemas.ts";

const W = 920;
const H = 640;
const CX = W / 2;
const CY = H / 2;
const RING = 190;

interface Placed {
  node: GraphNode;
  x: number;
  y: number;
  r: number;
}

/** Deterministic layout: tokens on a ring, shared owners pulled between their tokens, the rest outside. */
function layout(graph: Graph, showPools: boolean, showSingles: boolean): Placed[] {
  const assets = graph.nodes.filter((n) => n.type === "asset");
  const angle = new Map(
    assets.map((a, i) => [a.id, -Math.PI / 2 + (i / assets.length) * Math.PI * 2]),
  );
  const at = (id: string, r: number, offset = 0) => {
    const t = (angle.get(id) ?? 0) + offset;
    return { x: CX + Math.cos(t) * r, y: CY + Math.sin(t) * r };
  };
  const targets = new Map<string, string[]>();
  for (const e of graph.edges) targets.set(e.source, [...(targets.get(e.source) ?? []), e.target]);

  const placed: Placed[] = assets.map((a) => ({ node: a, ...at(a.id, RING), r: 24 }));
  const fan = new Map<string, number>();
  let shared = 0;
  for (const n of graph.nodes) {
    if (n.type === "asset") continue;
    const ts = targets.get(n.id) ?? [];
    if (n.type === "pool") {
      if (!showPools) continue;
      const a = ts[0] ?? "";
      const k = fan.get(a) ?? 0;
      fan.set(a, k + 1);
      placed.push({ node: n, ...at(a, RING + 72 + (k % 2) * 26, (k % 2 ? 1 : -1) * 0.1), r: 5 });
    } else if (ts.length >= 2) {
      // Centroid of the tokens it holds, pulled toward the middle so shared wallets sit inside.
      const pts = ts.map((t) => at(t, RING));
      const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
      const my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const jitter = (shared++ % 5) * 9 - 18;
      placed.push({
        node: n,
        x: CX + (mx - CX) * 0.62 + jitter,
        y: CY + (my - CY) * 0.62 - jitter / 2,
        r: 5 + ts.length * 1.5,
      });
    } else {
      if (!showSingles) continue;
      const a = ts[0] ?? "";
      const k = fan.get(a) ?? 0;
      fan.set(a, k + 1);
      const side = k % 2 ? 1 : -1;
      placed.push({
        node: n,
        ...at(a, RING + 112 + (k % 3) * 22, side * (0.16 + Math.floor(k / 2) * 0.07)),
        r: 3.5,
      });
    }
  }
  return placed;
}

function edgeColor(e: GraphEdge, owner: GraphNode | undefined) {
  if (e.type === "pool") return "var(--model)";
  if (owner?.type === "owner" && (owner.custodian || owner.treasury)) return "var(--dim)";
  if (owner?.type === "owner" && owner.kind === "program") return "var(--faint)";
  return "var(--loss)";
}

function nodeFill(n: GraphNode) {
  if (n.type === "asset") return tokenColor(n.id);
  if (n.type === "pool") return "var(--model)";
  if (n.custodian || n.treasury) return "var(--muted)";
  if (n.kind === "program") return "var(--faint)";
  return n.assets >= 2 ? "var(--loss)" : "var(--text-2)";
}

function Details({ id, graph }: { id: string; graph: Graph }) {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const n = byId.get(id);
  if (!n) return null;
  const edges = graph.edges.filter((e) => e.source === id || e.target === id);
  if (n.type === "asset") {
    const holds = edges.filter((e) => e.type === "holds");
    const pools = edges.filter((e) => e.type === "pool");
    return (
      <div className="k-grid" style={{ gap: 10, fontSize: 13 }}>
        <b style={{ fontSize: 15 }}>{n.label}</b>
        <dl className="k-kv">
          <dt className="muted">DEX liquidity</dt>
          <dd>{usdCompact(n.liquidityUsd)}</dd>
          <dt className="muted">Exchange depth</dt>
          <dd>{usdCompact(n.exchangeDepthUsd)}</dd>
          <dt className="muted">Holders shown</dt>
          <dd>
            {holds.length} of {n.holdersSampled} sampled
          </dd>
          <dt className="muted">Pools shown</dt>
          <dd>{pools.length}</dd>
        </dl>
        <a
          className="k-btn sm primary"
          href={paths.lab(`origin=${n.id}`)}
          onClick={linkTo(paths.lab(`origin=${n.id}`))}
        >
          Shock {n.label} in the lab
        </a>
      </div>
    );
  }
  if (n.type === "pool") {
    return (
      <div className="k-grid" style={{ gap: 8, fontSize: 13 }}>
        <b style={{ fontSize: 15 }}>{n.label}</b>
        <dl className="k-kv">
          <dt className="muted">DEX</dt>
          <dd>{n.dex ?? "—"}</dd>
          <dt className="muted">Reserve</dt>
          <dd>{usdCompact(n.reserveUsd)}</dd>
          <dt className="muted">Address</dt>
          <dd>
            <Address value={n.id} />
          </dd>
        </dl>
      </div>
    );
  }
  const holds = edges.filter((e): e is Extract<GraphEdge, { type: "holds" }> => e.type === "holds");
  return (
    <div className="k-grid" style={{ gap: 8, fontSize: 13 }}>
      <div>
        <Address value={n.id} n={6} />
        <div className="dim" style={{ fontSize: 12, marginTop: 4 }}>
          {n.custodian
            ? "Likely custodian: in the top holders of four or more tokens. Does not sell by default."
            : n.treasury
              ? "Likely treasury: holds 10% or more of a token's supply. Does not sell that token by default."
              : n.kind === "program"
                ? "Program-owned (a pool or vault): never sells in scenarios."
                : n.assets >= 2
                  ? `Wallet in the top holders of ${n.assets} tokens: a contagion channel.`
                  : "Wallet in the top holders of one token."}
        </div>
      </div>
      <table className="k-table">
        <tbody>
          {holds
            .sort((a, b) => b.sharePct - a.sharePct)
            .map((e) => (
              <tr key={e.id}>
                <td>{byId.get(e.target)?.label ?? e.target}</td>
                <td className="right">{e.sharePct.toFixed(2)}% of supply</td>
              </tr>
            ))}
        </tbody>
      </table>
      <a
        href={`https://solscan.io/account/${n.id}`}
        target="_blank"
        rel="noopener noreferrer"
        className="dim"
        style={{ fontSize: 12 }}
      >
        View on Solscan ↗
      </a>
    </div>
  );
}

export default function GraphPage() {
  const graph = useLoad("graph", api.graph);
  const query = useQuery();
  const [selected, setSelected] = useState<string | null>(query.get("focus"));
  const [showPools, setShowPools] = useState(true);
  const [showSingles, setShowSingles] = useState(true);
  const g = graph.data;
  const placed = useMemo(
    () => (g ? layout(g, showPools, showSingles) : []),
    [g, showPools, showSingles],
  );

  if (graph.error) return <ErrorState message={graph.error} retry={graph.retry} />;
  if (!g) return <PageSkeleton />;

  const pos = new Map(placed.map((p) => [p.node.id, p]));
  const neighbours = new Set<string>();
  if (selected) {
    neighbours.add(selected);
    for (const e of g.edges) {
      if (e.source === selected) neighbours.add(e.target);
      if (e.target === selected) neighbours.add(e.source);
    }
  }
  const sharedCount = g.nodes.filter(
    (n) => n.type === "owner" && n.assets >= 2 && !n.custodian,
  ).length;

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>Who connects which tokens</h1>
          <p>
            Tokens on the ring; owners of their largest accounts and their main pools around them.
            Wallets inside the ring hold two or more tokens: {sharedCount} of them, besides likely
            custodians. They are the paths a fall in one token can travel along.
          </p>
        </div>
        <div className="k-chips">
          <button
            type="button"
            className="k-chip"
            aria-pressed={showPools}
            onClick={() => setShowPools(!showPools)}
          >
            Pools
          </button>
          <button
            type="button"
            className="k-chip"
            aria-pressed={showSingles}
            onClick={() => setShowSingles(!showSingles)}
          >
            Single-token holders
          </button>
        </div>
      </div>

      <div className="k-grid k-cols-main">
        <Panel
          title="Dependency graph"
          hint={`Snapshot ${g.snapshotHash.slice(0, 8)}`}
          action={<Observed />}
          flush
        >
          <svg
            className="k-graph"
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Graph of tokens, their top holders and pools"
          >
            {g.edges.map((e) => {
              const a = pos.get(e.source);
              const b = pos.get(e.target);
              if (!a || !b) return null;
              const on = selected !== null && (e.source === selected || e.target === selected);
              const width = e.type === "holds" ? 0.6 + Math.min(4, Math.sqrt(e.sharePct)) : 1;
              return (
                <line
                  key={e.id}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={edgeColor(e, a.node)}
                  strokeWidth={on ? width + 1 : width}
                  strokeDasharray={e.type === "pool" ? "3 3" : undefined}
                  opacity={selected === null ? 0.35 : on ? 0.95 : 0.06}
                />
              );
            })}
            {placed.map((p) => {
              const n = p.node;
              const faded = selected !== null && !neighbours.has(n.id);
              const isSel = selected === n.id;
              const label =
                n.type === "asset"
                  ? n.label
                  : n.type === "owner"
                    ? `${n.label}, holds ${n.assets} tokens`
                    : n.label;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG shapes cannot be <button>; role + keys instead
                <g
                  key={n.id}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  style={{ cursor: "pointer", outline: "none" }}
                  opacity={faded ? 0.2 : 1}
                  onClick={() => setSelected(isSel ? null : n.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelected(isSel ? null : n.id);
                    }
                  }}
                >
                  <title>{label}</title>
                  {n.type === "pool" ? (
                    <rect
                      x={p.x - p.r}
                      y={p.y - p.r}
                      width={p.r * 2}
                      height={p.r * 2}
                      transform={`rotate(45 ${p.x} ${p.y})`}
                      fill="var(--bg)"
                      stroke="var(--model)"
                      strokeWidth={isSel ? 2.5 : 1.2}
                    />
                  ) : (
                    <circle
                      cx={p.x}
                      cy={p.y}
                      r={p.r}
                      fill={n.type === "asset" ? `${nodeFill(n)}22` : nodeFill(n)}
                      stroke={
                        n.type === "asset" ? nodeFill(n) : isSel ? "var(--text)" : "var(--bg)"
                      }
                      strokeWidth={n.type === "asset" ? (isSel ? 3 : 1.8) : 1.5}
                    />
                  )}
                  {n.type === "asset" && (
                    <text
                      x={p.x}
                      y={p.y + 1}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fontSize={11}
                      fontWeight={600}
                      fill="var(--text)"
                    >
                      {n.label.length > 8 ? `${n.label.slice(0, 7)}…` : n.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          <div
            className="k-legend"
            style={{ padding: "10px 16px", borderTop: "1px solid var(--line)" }}
          >
            <span>
              <i style={{ background: "var(--loss)" }} />
              Wallet holding 2+ tokens
            </span>
            <span>
              <i style={{ background: "var(--text-2)" }} />
              Wallet holding one
            </span>
            <span>
              <i style={{ background: "var(--muted)" }} />
              Likely custodian or treasury
            </span>
            <span>
              <i style={{ background: "var(--faint)" }} />
              Program
            </span>
            <span>
              <i style={{ background: "var(--model)" }} />
              Pool
            </span>
          </div>
        </Panel>

        <div className="k-grid" style={{ alignContent: "start" }}>
          <Panel
            title={selected ? "Selected" : "Select a node"}
            hint={
              selected
                ? undefined
                : "Click a token, wallet or pool to see what it holds and how big it is."
            }
          >
            {selected ? (
              <Details id={selected} graph={g} />
            ) : (
              <p className="muted" style={{ fontSize: 13 }}>
                Line width follows the share of a token's supply an owner holds.
              </p>
            )}
          </Panel>
          <Panel title="What's drawn">
            <div className="k-grid" style={{ gap: 6, fontSize: 12 }}>
              {Object.entries(g.legend).map(([k, v]) => (
                <p key={k} className="muted">
                  <b style={{ color: "var(--text)" }}>{k[0]?.toUpperCase() + k.slice(1)}</b>: {v}.
                </p>
              ))}
              <p className="dim">
                Left out to keep it readable: {g.truncated.owners} single-token owners and{" "}
                {g.truncated.pools} smaller pools. Every wallet shared between tokens is always
                kept.
              </p>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
