import { useEffect, useId, useState } from "react";
import {
  ErrorState,
  Note,
  PageSkeleton,
  Panel,
  Scenario,
  Stat,
  Sym,
} from "../components/s/kit.tsx";
import { api, useLoad, useMeta, useSnapshot } from "../lib/api.ts";
import { pct, signedPct, usd, usdCompact } from "../lib/format.ts";
import { go, paths, useQuery } from "../lib/route.ts";
import { panicName } from "../lib/scenario.ts";
import type { Meta, Params, Simulation } from "../lib/schemas.ts";
import "./lab.css";

function readParams(q: URLSearchParams, meta: Meta): Params {
  const num = (k: string, fallback: number, min: number, max: number) => {
    const v = Number(q.get(k));
    return q.has(k) && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
  };
  const d = meta.defaults;
  const r = meta.ranges;
  const origin = q.get("origin");
  return {
    origin:
      meta.universe.some((u) => u.mint === origin) && origin
        ? origin
        : (meta.universe[0]?.mint ?? ""),
    shock: num("shock", d.shock, r.shock.min, r.shock.max),
    alpha: num("alpha", d.alpha, r.alpha.min, r.alpha.max),
    liquidityWithdrawal: num(
      "w",
      d.liquidityWithdrawal,
      r.liquidityWithdrawal.min,
      r.liquidityWithdrawal.max,
    ),
    rounds: Math.round(num("rounds", d.rounds, r.rounds.min, r.rounds.max)),
    custodians: q.get("custodians") === "include" ? "include" : "exclude",
  };
}

export const queryOf = (p: Params) =>
  new URLSearchParams({
    origin: p.origin,
    shock: String(p.shock),
    alpha: String(p.alpha),
    w: String(p.liquidityWithdrawal),
    rounds: String(p.rounds),
    custodians: p.custodians,
  }).toString();

function Range(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: string;
  help: string;
  ends?: [string, string];
  onChange: (v: number) => void;
}) {
  const id = useId();
  return (
    <div className="k-field lab-field">
      <label htmlFor={id}>
        {props.label} <output htmlFor={id}>{props.show}</output>
      </label>
      <input
        id={id}
        className="k-range"
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        aria-describedby={`${id}-help`}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      {props.ends && (
        <div className="lab-ends" aria-hidden="true">
          <span>{props.ends[0]}</span>
          <span>{props.ends[1]}</span>
        </div>
      )}
      <p id={`${id}-help`} className="lab-help">
        {props.help}
      </p>
    </div>
  );
}

/** The result as one paragraph and one bar anyone can read: where the basket's money went. */
function Story({ sim }: { sim: Simulation }) {
  const start = sim.basket.startUsd;
  const end = sim.basket.endUsd;
  const calm = sim.basket.baselineEndUsd;
  const origin = sim.impacts.find((i) => i.mint === sim.params.origin);
  const others = sim.impacts
    .filter((i) => i.mint !== sim.params.origin)
    .sort((a, b) => b.drawdown - a.drawdown);
  const knock = others[0];
  const sold = sim.impacts.reduce((s, i) => s + i.soldUsd, 0);
  const shockLoss = Math.max(0, start - calm);
  const panicLoss = Math.max(0, calm - end);
  const count = sim.impacts.length;
  const each = start / Math.max(1, count);
  const waves = sim.rounds.slice(1).filter((r) => r.assets.some((a) => a.soldUsd > 1)).length;
  const share = (v: number) => `${Math.max(0, (v / start) * 100)}%`;

  return (
    <section className="lab-story">
      <div className="k-eyebrow">In plain words</div>
      <p>
        Say you hold {usd(each)} of each of the {count} tokens, {usd(start)} in all.{" "}
        <b>{origin?.symbol}</b> drops {pct(sim.params.shock)} on its own.{" "}
        {sim.params.alpha > 0 && sold > 1
          ? `Wallets that hold it, and other tokens too, see their losses and sell: ${usdCompact(sold)} over ${waves} ${waves === 1 ? "wave" : "waves"}. `
          : "Nobody reacts by selling, so only the first hit counts. "}
        You end with <b>{usd(end)}</b> <span className="loss">({signedPct(end / start - 1)})</span>.
        {panicLoss >= 1 && (
          <>
            {" "}
            With no panic selling it would have been {usd(calm)}, so the panic costs another{" "}
            <b className="loss">{usd(panicLoss)}</b>.
          </>
        )}
      </p>
      <p className="muted">
        {knock && knock.drawdown >= 0.01 ? (
          <>
            Biggest knock-on: <b>{knock.symbol}</b> falls {pct(knock.drawdown, 1)} although nothing
            happened to it directly. It shares holders with {origin?.symbol}.
          </>
        ) : (
          <>
            No other token falls more than 1%: the shock stays inside {origin?.symbol}, because few
            of its big holders own the others.
          </>
        )}
      </p>
      <div
        className="lab-money"
        role="img"
        aria-label={`Of ${usd(start)}: ${usd(end)} left, ${usd(shockLoss)} lost to the first drop, ${usd(panicLoss)} lost to panic selling.`}
      >
        <i className="kept" style={{ width: share(end) }} />
        <i className="shock" style={{ width: share(shockLoss) }} />
        <i className="panic" style={{ width: share(panicLoss) }} />
      </div>
      <ul className="lab-key">
        <li>
          <i className="kept" /> Still yours {usd(end)}
        </li>
        <li>
          <i className="shock" /> Lost to the first drop {usd(shockLoss)}
        </li>
        <li>
          <i className="panic" /> Lost to panic selling {usd(panicLoss)}
        </li>
      </ul>
    </section>
  );
}

/** Impacts, rounds and the basket for one simulation; shared with the report page. */
export function SimulationView({ sim }: { sim: Simulation }) {
  const base = new Map(sim.baseline.map((b) => [b.mint, b]));
  const origin = sim.impacts.find((i) => i.mint === sim.params.origin);
  const basket = sim.basket.endUsd / sim.basket.startUsd - 1;
  const baseline = sim.basket.baselineEndUsd / sim.basket.startUsd - 1;
  const others = sim.impacts.filter((i) => i.mint !== sim.params.origin);
  const hit = others.filter((i) => i.drawdown >= 0.05).length;
  const sold = others.reduce((s, i) => s + i.soldUsd, 0) + (origin?.soldUsd ?? 0);
  const rounds = sim.rounds.slice(1);

  return (
    <div className="k-grid">
      <Story sim={sim} />
      <div className="k-stats">
        <Stat
          label="Basket, with panic selling"
          value={signedPct(basket)}
          tone="loss"
          sub={`${signedPct(baseline)} if nobody panicked`}
        />
        <Stat label="Other tokens down 5% or more" value={`${hit} of ${others.length}`} />
        <Stat
          label="Sold by holders, all waves"
          value={usdCompact(sold)}
          sub="At the prices they got"
        />
        <Stat
          label="Waves that moved prices"
          value={`${rounds.filter((r) => r.assets.some((a) => a.soldUsd > 1)).length} of ${rounds.length}`}
        />
      </div>

      <Panel
        title="Where it lands"
        hint="How far each price ends below where it started. The grey mark on each bar is the same drop with nobody panicking."
        action={<Scenario />}
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table">
            <thead>
              <tr>
                <th>Token</th>
                <th className="right">If nobody panicked</th>
                <th className="right">With panic selling</th>
                <th style={{ width: "28%" }} />
                <th className="right">Sold by holders</th>
              </tr>
            </thead>
            <tbody>
              {[...sim.impacts]
                .sort((a, b) =>
                  a.mint === sim.params.origin
                    ? -1
                    : b.mint === sim.params.origin
                      ? 1
                      : b.drawdown - a.drawdown,
                )
                .map((i) => {
                  const b = base.get(i.mint)?.drawdown ?? 0;
                  return (
                    <tr
                      key={i.mint}
                      className={i.mint === sim.params.origin ? "selected" : undefined}
                    >
                      <td>
                        <Sym
                          mint={i.mint}
                          symbol={i.symbol}
                          sub={i.mint === sim.params.origin ? "Hit first" : undefined}
                        />
                      </td>
                      <td className="right dim">{signedPct(-b)}</td>
                      <td className={`right ${i.drawdown >= 0.05 ? "loss" : ""}`}>
                        {signedPct(-i.drawdown)}
                      </td>
                      <td>
                        <div className="k-bar" style={{ position: "relative" }}>
                          <i
                            style={{
                              width: `${Math.min(100, i.drawdown * 100)}%`,
                              background: "var(--loss)",
                            }}
                          />
                          <span
                            title="If nobody panicked"
                            style={{
                              position: "absolute",
                              top: -3,
                              bottom: -3,
                              width: 2,
                              left: `${Math.min(100, b * 100)}%`,
                              background: "var(--muted)",
                            }}
                          />
                        </div>
                      </td>
                      <td className="right">{usdCompact(i.soldUsd)}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel
        title="Wave by wave"
        hint="The first column is the hit itself. In each wave after it, every wallet looks at its worst loss so far and sells a matching share of everything it holds here; the darker the cell, the further that price is down."
        flush
      >
        <div className="k-table-wrap">
          <table className="k-table k-heat">
            <thead>
              <tr>
                <th>Token</th>
                {sim.rounds.map((r) => (
                  <th key={r.round} className="right">
                    {r.round === 0 ? "The hit" : `Wave ${r.round}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sim.impacts.map((i) => (
                <tr key={i.mint}>
                  <td>{i.symbol}</td>
                  {sim.rounds.map((r) => {
                    const a = r.assets.find((x) => x.mint === i.mint);
                    const d = a?.drawdown ?? 0;
                    return (
                      <td
                        key={r.round}
                        className="cell"
                        title={
                          a && r.round > 0 ? `Holders sold ${usdCompact(a.soldUsd)}` : undefined
                        }
                        style={{
                          background:
                            d > 0.001
                              ? `color-mix(in srgb, var(--loss) ${Math.round((0.06 + Math.min(1, d / 0.6) * 0.5) * 100)}%, transparent)`
                              : undefined,
                        }}
                      >
                        {d < 0.0005 ? "0%" : signedPct(-d)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function Controls({
  meta,
  p,
  set,
  held,
}: {
  meta: Meta;
  p: Params;
  set: (p: Params) => void;
  held: number | null;
}) {
  const symbol = meta.universe.find((u) => u.mint === p.origin)?.symbol ?? "";
  const preset = meta.presets.find(
    (x) =>
      x.shock === p.shock && x.alpha === p.alpha && x.liquidityWithdrawal === p.liquidityWithdrawal,
  );
  return (
    <Panel title="Your scenario" hint="Every setting is in the link, so you can share it as is.">
      <div className="k-grid" style={{ gap: 18 }}>
        <div className="k-field">
          <span className="k-field-label">Start from</span>
          <div className="lab-presets">
            {meta.presets.map((x) => (
              <button
                key={x.label}
                type="button"
                className="lab-preset"
                aria-pressed={preset === x}
                onClick={() =>
                  set({
                    ...p,
                    shock: x.shock,
                    alpha: x.alpha,
                    liquidityWithdrawal: x.liquidityWithdrawal,
                  })
                }
              >
                <b>{x.label}</b>
                <span>{x.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="k-field">
          <span className="k-field-label">Which token gets hit</span>
          <div className="k-chips">
            {meta.universe.map((u) => (
              <button
                key={u.mint}
                type="button"
                className="k-chip"
                aria-pressed={p.origin === u.mint}
                onClick={() => set({ ...p, origin: u.mint })}
              >
                {u.symbol}
              </button>
            ))}
          </div>
        </div>
        <Range
          label={`How far ${symbol} drops first`}
          value={p.shock}
          min={meta.ranges.shock.min}
          max={meta.ranges.shock.max}
          step={0.01}
          show={`−${pct(p.shock)}`}
          ends={[`−${pct(meta.ranges.shock.min)}`, `−${pct(meta.ranges.shock.max)}`]}
          help="The outside hit: a hack, a token unlock, bad news. Nothing else has moved yet."
          onChange={(v) => set({ ...p, shock: v })}
        />
        <Range
          label="How much holders panic"
          value={p.alpha}
          min={meta.ranges.alpha.min}
          max={meta.ranges.alpha.max}
          step={0.05}
          show={`${panicName(meta.panicLevels, p.alpha)} · α ${p.alpha}`}
          ends={[
            panicName(meta.panicLevels, meta.ranges.alpha.min),
            panicName(meta.panicLevels, meta.ranges.alpha.max),
          ]}
          help={
            p.alpha === 0
              ? "Holders sit tight, so you see only the first hit."
              : `A wallet that just watched a token fall ${pct(p.shock)} sells ${pct(p.alpha * p.shock)} of everything it holds among these tokens.`
          }
          onChange={(v) => set({ ...p, alpha: v })}
        />
        <Range
          label="Money pulled from the trading pools"
          value={p.liquidityWithdrawal}
          min={meta.ranges.liquidityWithdrawal.min}
          max={meta.ranges.liquidityWithdrawal.max}
          step={0.05}
          show={pct(p.liquidityWithdrawal)}
          ends={[
            pct(meta.ranges.liquidityWithdrawal.min),
            pct(meta.ranges.liquidityWithdrawal.max),
          ]}
          help={
            p.liquidityWithdrawal === 0
              ? "Pools keep all their money, so prices absorb selling as well as they do today."
              : `${pct(p.liquidityWithdrawal)} of the money in every pool leaves before the selling starts, so each sale pushes prices further.`
          }
          onChange={(v) => set({ ...p, liquidityWithdrawal: v })}
        />
        <Range
          label="Waves of selling"
          value={p.rounds}
          min={meta.ranges.rounds.min}
          max={meta.ranges.rounds.max}
          step={1}
          show={`${p.rounds} ${p.rounds === 1 ? "wave" : "waves"}`}
          help="In each wave, holders react to what the last one did. It stops early once nobody is newly hurt."
          onChange={(v) => set({ ...p, rounds: v })}
        />
        <div className="k-field lab-field">
          <span className="k-field-label">Exchanges and team wallets</span>
          <div className="k-chips">
            <button
              type="button"
              className="k-chip"
              aria-pressed={p.custodians === "exclude"}
              onClick={() => set({ ...p, custodians: "exclude" })}
            >
              Hold (realistic)
            </button>
            <button
              type="button"
              className="k-chip"
              aria-pressed={p.custodians === "include"}
              onClick={() => set({ ...p, custodians: "include" })}
            >
              Sell too (stress test)
            </button>
          </div>
          <p className="lab-help">
            {held === null ? "Some" : held} wallets look like exchanges (big holders of{" "}
            {meta.custodianMinTokens}+ tokens) or team treasuries ({meta.treasuryMinSharePct}%+ of a
            supply). They hold customer or locked funds, so by default they don't panic-sell.
          </p>
        </div>
        <button
          type="button"
          className="k-btn ghost sm"
          onClick={() => set(readParams(new URLSearchParams({ origin: p.origin }), meta))}
        >
          Reset to defaults
        </button>
      </div>
    </Panel>
  );
}

const STEPS = [
  ["Something hits one token", "Its price drops for an outside reason."],
  ["Its holders feel it", "Big wallets that hold it, and other tokens too, see a loss."],
  ["They sell", "They sell part of everything they hold, into the real pools."],
  ["Other prices follow", "Those sales push other tokens down, and the next wave starts."],
] as const;

export default function Lab() {
  const meta = useMeta();
  const snapshot = useSnapshot();
  const query = useQuery();
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const m = meta.data;
  const committed = m ? readParams(query, m) : null;
  // Sliders move the draft at once; the URL (and the request) follows once they settle.
  const [draft, setDraft] = useState<Params | null>(null);
  useEffect(() => {
    if (!draft) return;
    const t = setTimeout(() => {
      go(paths.lab(queryOf(draft)), { replace: true, keepScroll: true });
      setDraft(null);
    }, 250);
    return () => clearTimeout(t);
  }, [draft]);
  const p = draft ?? committed;
  const key = committed ? `sim:${queryOf(committed)}` : null;
  const sim = useLoad(key, () =>
    committed ? api.simulate(committed) : Promise.reject(new Error("No settings")),
  );

  if (meta.error) return <ErrorState message={meta.error} retry={meta.retry} />;
  if (!m || !p) return <PageSkeleton />;
  const set = (next: Params) => setDraft(next);
  const s = sim.data?.simulation ?? null;
  const symbol = m.universe.find((u) => u.mint === p.origin)?.symbol ?? "";

  const share = async () => {
    if (!s) return;
    setSharing(true);
    setShareError(null);
    try {
      const r = await api.createReport(s.snapshotId, s.params);
      go(paths.report(r.id));
    } catch (e) {
      setShareError(e instanceof Error ? e.message : "Could not create the report");
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="k-grid">
      <div className="k-page-head">
        <div>
          <h1>
            What if {symbol} suddenly fell {pct(p.shock)}?
          </h1>
          <p>
            Pick a token and how hard it gets hit. Stratum replays what the real wallets holding
            these tokens would sell, in the real trading pools, and shows where the damage lands. A
            "what if", not a prediction.
          </p>
        </div>
        <button
          type="button"
          className="k-btn primary"
          disabled={!s || sharing}
          onClick={() => void share()}
        >
          {sharing ? "Creating…" : "Share as report"}
        </button>
      </div>
      {shareError && <Note tone="error">{shareError}</Note>}
      <ol className="lab-steps">
        {STEPS.map(([title, text], i) => (
          <li key={title}>
            <span>{i + 1}</span>
            <div>
              <b>{title}</b>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="k-grid k-cols-main">
        <div style={{ minWidth: 0 }}>
          {sim.error ? (
            <ErrorState message={sim.error} retry={sim.retry} />
          ) : s ? (
            <SimulationView sim={s} />
          ) : (
            <PageSkeleton />
          )}
        </div>
        <div className="k-grid" style={{ alignContent: "start" }}>
          <Controls
            meta={m}
            p={p}
            set={set}
            held={
              snapshot.data
                ? snapshot.data.custodians.length + snapshot.data.treasuries.length
                : null
            }
          />
          {s && (
            <Panel title="Reproduce">
              <dl className="k-kv" style={{ fontSize: 12 }}>
                <dt className="muted">Snapshot</dt>
                <dd className="k-hash">{s.snapshotHash}</dd>
                <dt className="muted">Result</dt>
                <dd className="k-hash">{s.hash}</dd>
                <dt className="muted">Model</dt>
                <dd>{s.model}</dd>
              </dl>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
