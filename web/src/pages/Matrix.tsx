import { useState } from "react";
import { ErrorState, Observed, PageSkeleton, Panel, Scenario } from "../components/s/kit.tsx";
import { api, useLoad, useMeta } from "../lib/api.ts";
import { pct } from "../lib/format.ts";
import { go, paths } from "../lib/route.ts";
import { matrixKey } from "../lib/scenario.ts";
import type { Meta } from "../lib/schemas.ts";

type Grid = "modeledDrawdown" | "overlapPct" | "sharedOwners";

const GRIDS: { id: Grid; label: string; observed: boolean }[] = [
  { id: "modeledDrawdown", label: "Modeled fall", observed: false },
  { id: "overlapPct", label: "Supply held in common", observed: true },
  { id: "sharedOwners", label: "Shared wallets", observed: true },
];

function cellText(grid: Grid, v: number | null) {
  if (v === null) return "—";
  if (grid === "modeledDrawdown") return v < 0.0005 ? "0%" : `−${(v * 100).toFixed(1)}%`;
  if (grid === "overlapPct") return v === 0 ? "0" : `${v.toFixed(2)}%`;
  return String(v);
}

/** Intensity 0–1 per grid, so the colour scale means the same thing across settings. */
function intensity(grid: Grid, v: number | null, max: number) {
  if (v === null || v <= 0) return 0;
  // Below what the cell text can show, a shade would contradict the "0%" printed in it.
  if (grid === "modeledDrawdown") return v < 0.0005 ? 0 : Math.min(1, v / 0.6);
  return max > 0 ? Math.min(1, v / max) : 0;
}

export default function MatrixPage() {
  const meta = useMeta();
  if (meta.error) return <ErrorState message={meta.error} retry={meta.retry} />;
  if (!meta.data) return <PageSkeleton />;
  return <MatrixView meta={meta.data} />;
}

function MatrixView({ meta }: { meta: Meta }) {
  const d = meta.defaults;
  const [grid, setGrid] = useState<Grid>("modeledDrawdown");
  const [shock, setShock] = useState(d.shock);
  const [alpha, setAlpha] = useState(d.alpha);
  const [custodians, setCustodians] = useState(d.custodians);
  const w = d.liquidityWithdrawal;
  const key = matrixKey({ ...d, shock, alpha, custodians });
  const matrix = useLoad(key, () => api.matrix({ shock, alpha, w, custodians }));
  const m = matrix.data;
  const observed = GRIDS.find((g) => g.id === grid)?.observed ?? false;

  if (matrix.error) return <ErrorState message={matrix.error} retry={matrix.retry} />;

  const values = m ? m[grid].flat().filter((v): v is number => v !== null) : [];
  const max = Math.max(0, ...values);

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>If one token falls, which others follow?</h1>
          <p>
            Each row shocks one token; each column is another token. Two grids are observed facts
            about shared holders; one is the model's answer. They are kept apart on purpose.
          </p>
        </div>
      </div>

      <div className="k-chips">
        {GRIDS.map((g) => (
          <button
            key={g.id}
            type="button"
            className="k-chip"
            aria-pressed={grid === g.id}
            onClick={() => setGrid(g.id)}
          >
            {g.label}
            {g.observed ? (
              <span className="k-tag observed">Observed</span>
            ) : (
              <span className="k-tag scenario">Model</span>
            )}
          </button>
        ))}
      </div>

      <div className="k-chips" style={{ gap: 16 }}>
        {!observed && (
          <span className="k-chips">
            <span className="dim" style={{ fontSize: 12 }}>
              Shock
            </span>
            {meta.matrixShocks.map((s) => (
              <button
                key={s}
                type="button"
                className="k-chip"
                aria-pressed={shock === s}
                onClick={() => setShock(s)}
              >
                −{pct(s)}
              </button>
            ))}
          </span>
        )}
        {!observed && (
          <span className="k-chips">
            <span className="dim" style={{ fontSize: 12 }}>
              Holder response α
            </span>
            {meta.ranges.alpha.grid.map((a) => (
              <button
                key={a}
                type="button"
                className="k-chip"
                aria-pressed={alpha === a}
                onClick={() => setAlpha(a)}
              >
                {a}
              </button>
            ))}
          </span>
        )}
        <span className="k-chips">
          <span className="dim" style={{ fontSize: 12 }}>
            Custodians and treasuries
          </span>
          <button
            type="button"
            className="k-chip"
            aria-pressed={custodians === "exclude"}
            onClick={() => setCustodians("exclude")}
          >
            Hold
          </button>
          <button
            type="button"
            className="k-chip"
            aria-pressed={custodians === "include"}
            onClick={() => setCustodians("include")}
          >
            Sell too
          </button>
        </span>
      </div>

      {!m ? (
        <PageSkeleton />
      ) : (
        <Panel
          title={GRIDS.find((g) => g.id === grid)?.label ?? ""}
          hint={m.definitions[grid]}
          action={
            observed ? (
              <Observed />
            ) : (
              <Scenario>
                −{pct(shock)} · α {alpha} · 25% liquidity withdrawn
              </Scenario>
            )
          }
          flush
        >
          <div className="k-table-wrap">
            <table className="k-table k-heat">
              <thead>
                <tr>
                  <th>{observed ? "Row token ↓ · column token →" : "Shocked ↓ · affected →"}</th>
                  {m.assets.map((a) => (
                    <th key={a.mint} className="right">
                      {a.symbol}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.assets.map((row, i) => (
                  <tr key={row.mint}>
                    <td>
                      <button
                        type="button"
                        className="k-btn ghost sm"
                        title={`Shock ${row.symbol} in the lab`}
                        onClick={() =>
                          go(
                            paths.lab(
                              new URLSearchParams({
                                origin: row.mint,
                                shock: String(shock),
                                alpha: String(alpha),
                                custodians,
                              }).toString(),
                            ),
                          )
                        }
                      >
                        {row.symbol}
                      </button>
                    </td>
                    {m.assets.map((col, j) => {
                      const v = m[grid][i]?.[j] ?? null;
                      const t = i === j ? 0 : intensity(grid, v, max);
                      const hue = observed ? "var(--model)" : "var(--loss)";
                      return (
                        <td
                          key={col.mint}
                          className="cell"
                          title={
                            i === j
                              ? "Same token"
                              : `${row.symbol} → ${col.symbol}: ${cellText(grid, v)}`
                          }
                          style={{
                            background:
                              t > 0
                                ? `color-mix(in srgb, ${hue} ${Math.round((0.08 + t * 0.55) * 100)}%, transparent)`
                                : undefined,
                            color: i === j ? "var(--dim)" : undefined,
                          }}
                        >
                          {i === j ? "·" : cellText(grid, v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p
            className="dim"
            style={{ padding: "10px 16px", fontSize: 12, borderTop: "1px solid var(--line)" }}
          >
            {observed
              ? "Directional: the row token's top-holder wallets, measured as a share of the column token's supply." +
                (custodians === "exclude"
                  ? " Likely custodians are left out."
                  : " Likely custodians are included.")
              : `Each cell is a separate run of the model on snapshot ${m.snapshotHash.slice(0, 8)}. Select a row to open it in the lab.`}
          </p>
        </Panel>
      )}
    </div>
  );
}
